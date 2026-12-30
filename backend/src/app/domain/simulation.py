from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from app.domain.base import CamelModel
from app.domain.creation import CreationStatus
from app.domain.economics import EconomicsSnapshot
from app.domain.field import Crop
from app.domain.optimization import OptimizationSettings, SimulationResultSummary
from app.domain.saedskifte import RotationGroupSnapshot
from app.domain.soil import is_sandjord

# (afgrode_kode, kg N/ha, is husdyrgødning): hashable for the evaluator's caches.
AutumnPlan = tuple[tuple[int, float, bool], ...]


class AutumnAllocation(CamelModel):
    """The part of a crop's N-norm spread in the autumn before its harvest."""

    afgrode_kode: int = Field(gt=0)
    kg_n_ha: float = Field(gt=0, allow_inf_nan=False)
    fertiliser: Literal["mineral", "manure"] = "mineral"

# The two N ceilings of the økologisk arealstøtte, in kg utilised N per ha
# harmoniareal as a farm average: the basis støtte allows 107, and the tillæg
# for reduceret N-tilførsel is paid on top of it for a farm that keeps to 65.
OEKO_N_LOFT_BASIS = 107
OEKO_N_LOFT_REDUCERET = 65


def gets_oeko_n_tillaeg(driftsform: str, oeko_n_loft: int) -> bool:
    """Whether the farm gets the tillæg for reduceret N-tilførsel."""
    return driftsform == "Økologisk" and oeko_n_loft == OEKO_N_LOFT_REDUCERET


class GodningSettings(CamelModel):
    """Scenario-level gødning selection (Phase 13).

    Ported from streamlit_app.py's "Organisk gødning" sidebar and now fully
    decoupled from the selected sædskifter/variants. It was previously bundled
    through saedskifte_kategorier's category system. These are the same three
    values candidate_evaluator.compute_n_inputs has used since Phase 2, but
    they are no longer looked up through a category string.
    """

    driftsform: Literal["Konventionel", "Økologisk"] = "Konventionel"
    org_mineral_n: float = Field(default=0.0, ge=0)
    mineralsk_andel_pct: float = Field(default=100.0, gt=0, le=100)
    only_organic: bool = False
    # Tonnage overview (streamlit_app.py's "Reference — ton-overblik", lines
    # 1016-1018): the gødning's N content, used to convert kg N to tonnes of
    # gødning. The default matches the old app; kvæggylle is typically 4-7.
    n_indhold_kg_per_ton: float = Field(default=6.0, gt=0)
    # Empty means efterårstildeling is off and the whole norm is spread in spring.
    autumn_allocations: list[AutumnAllocation] = Field(default_factory=list)

    @field_validator("autumn_allocations")
    @classmethod
    def validate_autumn_allocations(
        cls, value: list[AutumnAllocation],
    ) -> list[AutumnAllocation]:
        codes = [allocation.afgrode_kode for allocation in value]
        if len(codes) != len(set(codes)):
            raise ValueError("Autumn allocations must use unique afgrode_kode values")
        return value

    def autumn_plan(self) -> AutumnPlan:
        return tuple(
            (allocation.afgrode_kode, allocation.kg_n_ha, allocation.fertiliser == "manure")
            for allocation in self.autumn_allocations
        )

    # An økologisk farm chooses one of the arealstøtte's two ceilings on its
    # average utilised N per ha harmoniareal. Konventionel simulations ignore it.
    oeko_n_loft: Literal[107, 65] = OEKO_N_LOFT_BASIS

    @property
    def bruger_husdyrgodning(self) -> bool:
        """Whether any husdyrgødning is spread.

        Økologisk covers the whole N-norm with it; konventionel spreads it only
        up to the allowed utilised N, so a limit of 0 means none at all.
        """
        return self.driftsform == "Økologisk" or self.org_mineral_n > 0

    @property
    def oeko_n_loft_kg_ha(self) -> int | None:
        """The ceiling the optimisation holds the farm average to, if there is one."""
        return self.oeko_n_loft if self.driftsform == "Økologisk" else None

    @property
    def oeko_n_tillaeg(self) -> bool:
        return gets_oeko_n_tillaeg(self.driftsform, self.oeko_n_loft)


class CropPercentageConstraint(CamelModel):
    crop: Crop
    minimum_percentage: float = Field(ge=0, le=100)


def _check_area_bounds(min_area_ha: float | None, max_area_ha: float | None, kind: str) -> None:
    if min_area_ha is None and max_area_ha is None:
        raise ValueError(f"At least one {kind} area bound is required")
    if min_area_ha is not None and max_area_ha is not None and min_area_ha > max_area_ha:
        raise ValueError("min_area_ha cannot exceed max_area_ha")


class CropAreaLimit(CamelModel):
    """Hectares of one exact crop code allowed in each planning year."""

    afgrode_kode: int = Field(gt=0)
    min_area_ha: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    max_area_ha: float | None = Field(default=None, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_bounds(self) -> "CropAreaLimit":
        _check_area_bounds(self.min_area_ha, self.max_area_ha, "crop")
        return self


# Named like the simulation's three choices in dyrkningspraksis, so a limit can
# be matched to the choice that switches its udlæg on or off.
VirkemiddelType = Literal["efterafgrode", "mellemafgrode", "tidlig_saaning"]


class VirkemiddelAreaLimit(CamelModel):
    """Hectares with efterafgrøde, mellemafgrøde or tidlig såning in each planning year."""

    virkemiddel_type: VirkemiddelType
    min_area_ha: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    max_area_ha: float | None = Field(default=None, ge=0, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_bounds(self) -> "VirkemiddelAreaLimit":
        _check_area_bounds(self.min_area_ha, self.max_area_ha, "virkemiddel")
        return self


class CropIntervalRule(CamelModel):
    """Minimum number of years between two crops of one group on the same mark.

    `afgrode_koder` is the group (for example every kartoffel code), and
    `min_years` the smallest allowed difference in calendar years between a
    planned year with a crop from the group and the mark's last reported year
    with one: 4 means "højst hvert 4. år", so three other years in between.
    Only the mark's history before 2027 counts; the planned years are not
    checked against each other. The optimization shifts a sædskifte's start
    year when that is enough to keep the rule.
    """

    afgrode_koder: list[int] = Field(min_length=1)
    min_years: int = Field(ge=2, le=8)

    @field_validator("afgrode_koder")
    @classmethod
    def validate_afgrode_koder(cls, value: list[int]) -> list[int]:
        if len(set(value)) != len(value):
            raise ValueError("Crop interval rules must use unique afgrode_kode values")
        if any(code <= 0 for code in value):
            raise ValueError("Crop interval rules need positive afgrode_kode values")
        return value


class KystvandoplandNLoadCap(CamelModel):
    """Udledning cap for one kystvandopland.

    A simulering's marker may span several oplande. The bekendtgørelse enforces
    udledning per kystvandopland, never as one combined total; see FarmSidebar's
    corresponding Aktuel visning. `kystvand_id=None` covers marker without an
    associated opland. An opland without an entry here is unlimited.
    """

    kystvand_id: int | None = None
    max_n_load_kg: float | None = Field(default=None, ge=0)


class OptimizationConstraints(CamelModel):
    max_n_load_by_kystvandopland: list[KystvandoplandNLoadCap] = Field(default_factory=list)
    min_fen: float | None = Field(default=None, ge=0)
    max_fen: float | None = Field(default=None, ge=0)
    max_distinct_rotations: int | None = Field(default=None, ge=0, strict=True)
    # Tonnes of husdyrgødning the whole farm spreads in each planning year.
    min_husdyrgodning_ton: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    max_husdyrgodning_ton: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    max_fields_with_new_rotation: int | None = Field(default=None, ge=0)
    crop_percentages: list[CropPercentageConstraint] = Field(default_factory=list)
    crop_area_limits: list[CropAreaLimit] = Field(default_factory=list)
    virkemiddel_area_limits: list[VirkemiddelAreaLimit] = Field(default_factory=list)
    crop_interval_rules: list[CropIntervalRule] = Field(default_factory=list)
    # UI-only memory of the last globally-applied allowed-rotation selection
    # from the simulation field list. The solver does not read this; it exists
    # purely so the checklist reloads in the same state next time the user
    # opens the simulation. `None` means "never applied".
    globally_allowed_rotation_ids: list[str] | None = None

    @field_validator("crop_percentages")
    @classmethod
    def validate_crop_percentages(
        cls,
        value: list[CropPercentageConstraint],
    ) -> list[CropPercentageConstraint]:
        crops = [constraint.crop for constraint in value]
        if len(crops) != len(set(crops)):
            raise ValueError("Afgrødeandel-krav kan ikke indeholde samme afgrøde flere gange")

        return value

    @field_validator("crop_area_limits")
    @classmethod
    def validate_crop_area_limits(cls, value: list[CropAreaLimit]) -> list[CropAreaLimit]:
        codes = [limit.afgrode_kode for limit in value]
        if len(codes) != len(set(codes)):
            raise ValueError("Crop area limits must use unique afgrode_kode values")
        return value

    @field_validator("virkemiddel_area_limits")
    @classmethod
    def validate_virkemiddel_area_limits(
        cls, value: list[VirkemiddelAreaLimit]
    ) -> list[VirkemiddelAreaLimit]:
        types = [limit.virkemiddel_type for limit in value]
        if len(types) != len(set(types)):
            raise ValueError("Virkemiddel area limits must use unique virkemiddel_type values")
        return value

    @field_validator("crop_interval_rules")
    @classmethod
    def validate_crop_interval_rules(
        cls, value: list[CropIntervalRule]
    ) -> list[CropIntervalRule]:
        codes = [code for rule in value for code in rule.afgrode_koder]
        if len(codes) != len(set(codes)):
            raise ValueError("An afgrode_kode can belong to only one crop interval rule")
        return value

    @field_validator("globally_allowed_rotation_ids")
    @classmethod
    def validate_globally_allowed_rotation_ids(
        cls,
        value: list[str] | None,
    ) -> list[str] | None:
        if value is None:
            return value
        if len(set(value)) != len(value):
            raise ValueError("Globalt tilladte sædskifte-id'er skal være unikke")
        return value

    @model_validator(mode="after")
    def validate_percentage_sum(self) -> "OptimizationConstraints":
        total_percentage = sum(
            constraint.minimum_percentage for constraint in self.crop_percentages
        )
        if total_percentage > 100:
            raise ValueError("Afgrødeandel-krav kan ikke overstige 100 procent samlet")

        return self

    @model_validator(mode="after")
    def validate_fen_range(self) -> "OptimizationConstraints":
        if self.min_fen is not None and self.max_fen is not None and self.min_fen > self.max_fen:
            raise ValueError("min_fen cannot exceed max_fen")

        return self

    @model_validator(mode="after")
    def validate_husdyrgodning_ton_range(self) -> "OptimizationConstraints":
        low, high = self.min_husdyrgodning_ton, self.max_husdyrgodning_ton
        if low is not None and high is not None and low > high:
            raise ValueError("min_husdyrgodning_ton cannot exceed max_husdyrgodning_ton")

        return self


class VandingUndtagelse(CamelModel):
    imk_id: int
    tilvalgte_afgrode_koder: list[int] = Field(default_factory=list)
    fravalgte_afgrode_koder: list[int] = Field(default_factory=list)


class VandingSettings(CamelModel):
    imk_ids: list[int] = Field(default_factory=list)
    afgrode_koder: list[int] = Field(default_factory=list)
    undtagelser: list[VandingUndtagelse] = Field(default_factory=list)

    def crops_for(self, imk_id: int | None, jbnr: int) -> frozenset[int]:
        if imk_id not in self.imk_ids or not is_sandjord(jbnr):
            return frozenset()
        crops = set(self.afgrode_koder)
        for undtagelse in self.undtagelser:
            if undtagelse.imk_id == imk_id:
                crops |= set(undtagelse.tilvalgte_afgrode_koder)
                crops -= set(undtagelse.fravalgte_afgrode_koder)
        return frozenset(crops)


class Simulation(CamelModel):
    # Server-resolved inputs: None means resolve latest; a job captures an explicit map.
    rotation_groups: dict[str, RotationGroupSnapshot] | None = None
    fields_initialized: bool = True  # Legacy simulations already have their field snapshot.
    # Stored simulations and queued snapshots without a horizon predate short runs.
    # CreateSimulationRequest writes the new default explicitly.
    optimization_settings: OptimizationSettings = Field(
        default_factory=lambda: OptimizationSettings(long_simulation=True)
    )

    @field_validator("optimization_settings", mode="before")
    @classmethod
    def read_saved_horizon(cls, value):
        if isinstance(value, dict) and not {"long_simulation", "longSimulation"} & value.keys():
            return {**value, "long_simulation": True}
        return value

    economics_module_id: str = "standard"
    economics_snapshot: EconomicsSnapshot = Field(default_factory=EconomicsSnapshot)
    creation_status: CreationStatus = "done"
    economics_recalculation_failed: bool = False
    revision: int = 0
    result: SimulationResultSummary = Field(default_factory=SimulationResultSummary)
    id: str
    farm_id: str
    comparison_availability: dict | None = None
    name: str
    created_at: str
    constraints: OptimizationConstraints = Field(default_factory=OptimizationConstraints)
    # Editable library variants and N-norm levels used to generate alternatives
    # in memory on each optimization run.
    rotation_saedskiftevarianter: list[str] = Field(default_factory=list)
    rotation_n_norm_procenter: list[str] = Field(default_factory=list)
    # Gødning selection (Phase 13), independent of rotation_saedskiftevarianter.
    # Safe default for existing stored simuleringer: interpreted as "pure
    # mineral gødning, konventionel", following the same "reconstruct for
    # correct figures" precedent as other additive Phase 7/8/9 scenarie attributes.
    godning: GodningSettings = Field(default_factory=GodningSettings)
    # Sowing date/establishment interval for efterafgrøde (EEA), applying to
    # every year with efterafgrøde across the scenarie's marker (see
    # streamlit_app.py's global "applies to all years with efterafgrøde"
    # setting). eea_fdato is either one of four §37 interval dates or one of 30
    # §38 daily dates, depending on eea_precision_dagsbasis.
    eea_fdato: str = "20/8"
    eea_precision_dagsbasis: bool = False
    # Harvest-date interval of the majs (§ 43, stk. 3), which gives an
    # efterafgrøde sown as udlæg in it its effect: 28 % to 15/9, 19 % to 29/9,
    # 10 % to 12/10, none later. One setting for every year with majs and
    # efterafgrøde, independent of eea_fdato and eea_precision_dagsbasis.
    majs_hoestdato: str = "29/9"
    praecisionsjordbrug: bool = False
    tidlig_saaning: bool = True
    mellemafgrode: bool = True
    efterafgrode: bool = True
    vanding: VandingSettings = Field(default_factory=VandingSettings)


def active_husdyrgodning_ton_limits(simulation) -> tuple[float | None, float | None]:
    """The (min, max) tonnes per year that apply; neither without husdyrgødning."""
    if not simulation.godning.bruger_husdyrgodning:
        return None, None
    return (
        simulation.constraints.min_husdyrgodning_ton,
        simulation.constraints.max_husdyrgodning_ton,
    )


def active_virkemiddel_area_limits(simulation) -> tuple[VirkemiddelAreaLimit, ...]:
    """The limits that apply: those whose choice the simulation has switched on."""
    return tuple(
        limit
        for limit in simulation.constraints.virkemiddel_area_limits
        if getattr(simulation, limit.virkemiddel_type)
    )


class CreateSimulationRequest(CamelModel):
    optimization_settings: OptimizationSettings = Field(default_factory=OptimizationSettings)
    economics_module_id: str | None = None
    request_id: UUID | None = None
    optimize_on_create: bool = False
    name: str = Field(min_length=1)
    constraints: OptimizationConstraints = Field(default_factory=OptimizationConstraints)
    # Flat list of selected saedskiftevariant IDs (from the expandable list in
    # "Nyt scenarie", which still groups by category for browsing). The gødning
    # below is fully independent of this selection, as specified in Phase 13.
    saedskiftevarianter: list[str] = Field(default_factory=list)
    n_norm_procenter: list[str] = Field(default_factory=list)
    godning: GodningSettings = Field(default_factory=GodningSettings)
    eea_fdato: str = "20/8"
    eea_precision_dagsbasis: bool = False
    majs_hoestdato: str = "29/9"
    praecisionsjordbrug: bool = False
    tidlig_saaning: bool = True
    mellemafgrode: bool = True
    efterafgrode: bool = True
    vanding: VandingSettings = Field(default_factory=VandingSettings)
    # "Kopier som ny": a simulation of the same farm whose fields, with their locks
    # and manual rotations, and saved result the new one starts from.
    copy_from: str | None = None

    @field_validator("name")
    @classmethod
    def trim_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Give the simulation a name")
        return value


class UpdateSimulationRequest(CamelModel):
    expected_revision: int = Field(ge=0)
    name: str | None = Field(default=None, min_length=1)
    economics_module_id: str | None = None
    constraints: OptimizationConstraints | None = None
    saedskiftevarianter: list[str] | None = None
    n_norm_procenter: list[str] | None = None
    godning: GodningSettings | None = None
    eea_fdato: str | None = None
    eea_precision_dagsbasis: bool | None = None
    majs_hoestdato: str | None = None
    praecisionsjordbrug: bool | None = None
    tidlig_saaning: bool | None = None
    mellemafgrode: bool | None = None
    efterafgrode: bool | None = None
    vanding: VandingSettings | None = None
    optimization_settings: OptimizationSettings | None = None

    @model_validator(mode="after")
    def validate_nonnull_settings(self):
        for key in self.model_fields_set - {"economics_module_id"}:
            if getattr(self, key) is None:
                raise ValueError(f"{key} cannot be null")
        if self.name is not None:
            self.name = self.name.strip()
            if not self.name:
                raise ValueError("Give the simulation a name")
        return self
