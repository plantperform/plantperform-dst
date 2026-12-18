from dataclasses import dataclass, field
from typing import Literal

from app.domain.optimization import NUM_YEARS, QuotaTradeSetting
from app.domain.rotation_candidate import RotationCandidateEvaluation, RotationYear
from app.domain.simulation import CropAreaLimit

OptimizationStatus = Literal["OPTIMAL", "FEASIBLE", "INFEASIBLE", "UNKNOWN"]

# CP-SAT stops once its solution is proven to be within this fraction of the
# best possible DB2, and then reports OPTIMAL - so OPTIMAL means "within
# 0.3 %", not "proven best". Closing the last fraction of a percent was most of
# a run's time on larger farms.
RELATIVE_GAP_LIMIT = 0.003

SCALE = 1000


def scale(value: float) -> int:
    return round(value * SCALE)


@dataclass(frozen=True)
class UdlaegAreaLimit:
    """Hectares allowed in each planning year with any of these udlægskoder."""

    # Danish, as it appears when the solver explains a conflict.
    navn: str
    udlaeg_koder: frozenset[int]
    min_area_ha: float | None = None
    max_area_ha: float | None = None


@dataclass(frozen=True)
class RotationOption:
    key: str
    id: str
    years: tuple[RotationYear, ...]
    db2: float
    n_load: float
    leaching: float
    fen: float
    # Cycle averages of the whole mark: kg utilised N and ha harmoniareal. They
    # only matter to the ceiling on the average utilised N per ha harmoniareal.
    udnyttet_n: float = 0.0
    harmoni_area_ha: float = 0.0
    candidate: RotationCandidateEvaluation | None = None
    # Cycle average of the whole mark: tonnes of husdyrgødning a year.
    husdyrgodning_ton: float = 0.0


@dataclass(frozen=True)
class FieldInput:
    id: str
    # The mark's beregningsareal, the hectares an afgrøde counts with in an area limit.
    area_ha: float
    kystvand_id: int | None
    options: tuple[RotationOption, ...]
    kvotegivende: bool = True


@dataclass(frozen=True)
class FixedFieldContribution:
    """A locked mark's already-decided db2/n_load/leaching/fen.

    Locked marks (allowed_rotation_ids restricts them to one candidate) are
    not solver decision variables - there is nothing to choose. Their
    contribution is added directly to the totals and to the kystvandopland
    they draw quota from, without a CP-SAT variable.
    """

    kystvand_id: int | None
    db2: float
    n_load: float
    leaching: float
    fen: float
    kvotegivende: bool = True
    area_ha: float = 0.0
    crop_codes_by_year: tuple[int, ...] = ()
    udlaeg_koder_by_year: tuple[int | None, ...] = ()
    udnyttet_n: float = 0.0
    harmoni_area_ha: float = 0.0
    counted_rotation: str | None = None
    husdyrgodning_ton: float = 0.0


@dataclass(frozen=True)
class ConstraintsInput:
    # Udledning cap per kystvandopland (key=kystvand_id, None for marker without
    # an associated opland). The bekendtgørelse calculates udledning per opland,
    # never across oplande; see FarmSidebar's corresponding Aktuel visning. An
    # opland absent here is unlimited. A cap is enforced only for oplande that
    # actually contain marker in this simulering.
    max_n_load_by_kystvandopland: dict[int | None, float]
    min_fen: float | None
    max_fen: float | None
    crop_area_limits: tuple[CropAreaLimit, ...] = ()
    udlaeg_area_limits: tuple[UdlaegAreaLimit, ...] = ()
    # The økologisk arealstøtte's ceiling on the farm's average utilised N, in
    # kg per ha harmoniareal. None for a farm without one.
    max_udnyttet_n_per_harmoni_ha: float | None = None
    max_distinct_rotations: int | None = None
    # Tonnes of husdyrgødning on the whole farm a year.
    min_husdyrgodning_ton: float | None = None
    max_husdyrgodning_ton: float | None = None


@dataclass(frozen=True)
class OptimizationInput:
    fields: tuple[FieldInput, ...]
    constraints: ConstraintsInput
    time_limit_seconds: float
    fixed_fields: tuple[FixedFieldContribution, ...] = ()
    planning_years: int = NUM_YEARS


@dataclass(frozen=True)
class AssignedRotation:
    field_id: str
    rotation_id: str
    years: tuple[RotationYear, ...]
    db2: float
    n_load: float
    leaching: float
    fen: float


@dataclass(frozen=True)
class OptimizationOutput:
    status: OptimizationStatus
    assignments: tuple[AssignedRotation, ...]
    total_db2: float
    total_n_load_kg: float
    total_leaching_kg: float
    total_fen: float
    optimality_gap_pct: float | None = None
    gap_limit_pct: float = RELATIVE_GAP_LIMIT * 100


# Phase 11, "Års-optimering": per-calendar-year udledning cap, DB fluctuation
# limit, and automatic rotation offset (start_year) as an additional decision
# variable. This is an additive peer system to RotationOption,
# ConstraintsInput, and solve() above; it does not alter the existing system.


@dataclass(frozen=True)
class YearlyRotationOption:
    key: str
    id: str
    candidate: RotationCandidateEvaluation
    years: tuple[RotationYear, ...]
    db2_by_year: tuple[float, ...]
    n_load_by_year: tuple[float, ...]
    leaching_by_year: tuple[float, ...]
    fen: float
    fen_by_year: tuple[float, ...]
    # Per calendar year: kg utilised N and ha harmoniareal of the whole mark.
    udnyttet_n_by_year: tuple[float, ...] = ()
    harmoni_area_by_year: tuple[float, ...] = ()
    # Per calendar year: tonnes of husdyrgødning on the whole mark.
    husdyrgodning_ton_by_year: tuple[float, ...] = ()


@dataclass(frozen=True)
class YearlyFieldInput:
    id: str
    area_ha: float
    kystvand_id: int | None
    options: tuple[YearlyRotationOption, ...]
    kvotegivende: bool = True


@dataclass(frozen=True)
class FixedYearlyFieldContribution:
    """A locked mark's already-decided per-calendar-year contribution.

    Same role as FixedFieldContribution, but per year - db2_by_year,
    n_load_by_year, leaching_by_year and fen_by_year each hold planning_years
    entries, taken as-is from the mark's locked candidate (no re-evaluation,
    no shifting).
    """

    kystvand_id: int | None
    db2_by_year: tuple[float, ...]
    n_load_by_year: tuple[float, ...]
    leaching_by_year: tuple[float, ...]
    fen: float
    fen_by_year: tuple[float, ...]
    kvotegivende: bool = True
    area_ha: float = 0.0
    crop_codes_by_year: tuple[int, ...] = ()
    udlaeg_koder_by_year: tuple[int | None, ...] = ()
    udnyttet_n_by_year: tuple[float, ...] = ()
    harmoni_area_by_year: tuple[float, ...] = ()
    counted_rotation: str | None = None
    husdyrgodning_ton_by_year: tuple[float, ...] = ()


@dataclass(frozen=True)
class YearlyConstraintsInput:
    # Same per-kystvandopland principle as ConstraintsInput, but with an
    # annual cap tuple per opland instead of one value.
    max_n_load_by_kystvandopland_and_year: dict[int | None, tuple[float | None, ...]]
    db2_swing_pct: float | None
    min_fen: float | None
    max_fen: float | None
    crop_area_limits: tuple[CropAreaLimit, ...] = ()
    udlaeg_area_limits: tuple[UdlaegAreaLimit, ...] = ()
    quota_trades: tuple[QuotaTradeSetting, ...] = ()
    kvote_by_kystvandopland: dict[int, float] = field(default_factory=dict)
    # Held in every calendar year, like the udledning caps.
    max_udnyttet_n_per_harmoni_ha: float | None = None
    max_distinct_rotations: int | None = None
    # Tonnes of husdyrgødning on the whole farm, held in every calendar year.
    min_husdyrgodning_ton: float | None = None
    max_husdyrgodning_ton: float | None = None


@dataclass(frozen=True)
class YearlyOptimizationInput:
    fields: tuple[YearlyFieldInput, ...]
    constraints: YearlyConstraintsInput
    time_limit_seconds: float
    fixed_fields: tuple[FixedYearlyFieldContribution, ...] = ()
    relative_gap_limit: float = RELATIVE_GAP_LIMIT
    planning_years: int = NUM_YEARS


@dataclass(frozen=True)
class YearlyOptimizationOutput:
    status: OptimizationStatus
    assignments: tuple[AssignedRotation, ...]
    total_db2: float
    total_n_load_kg: float
    total_leaching_kg: float
    total_fen: float
    total_db2_by_year: tuple[float, ...]
    total_n_load_by_year: tuple[float, ...]
    # Net kg per year by kystvandopland: positive buys, negative sells.
    # total_db2 remains the crops' DB2, before quota payments.
    quota_trades: dict[int, tuple[int, ...]] = field(default_factory=dict)
    # Upper bound on net DB2 in the active search space. Quota curves always
    # use the full space. Can be set even without a solution (UNKNOWN).
    db2_upper_bound: float | None = None
    optimality_gap_pct: float | None = None
    gap_limit_pct: float = RELATIVE_GAP_LIMIT * 100
