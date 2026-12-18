"""Fine-grained sædskifte candidates.

References a (saedskiftevariant, variant, N-norm %) combination in
services.rotations.saedskifte_library and a single year position (a real
afgrødekode) in a generated rotation.

RotationCandidateRef is serialized as one composite ID ("11:1:100"), allowing
the existing FieldRecord.allowed_rotation_ids: list[str] field to be reused
unchanged (see the Phase 5 cutover plan).
"""

from __future__ import annotations

from pydantic import Field

from app.domain.base import CamelModel


class RotationCandidateRef(CamelModel):
    saedskiftevariant: str = Field(min_length=1)
    variant: str = Field(min_length=1)
    n_norm_pct: str = Field(min_length=1)

    def to_id(self) -> str:
        return f"{self.saedskiftevariant}:{self.variant}:{self.n_norm_pct}"

    @classmethod
    def from_id(cls, value: str) -> RotationCandidateRef:
        saedskiftevariant, rest = value.split(":", 1)
        variant, n_norm_pct = rest.rsplit(":", 1)
        return cls(saedskiftevariant=saedskiftevariant, variant=variant, n_norm_pct=n_norm_pct)


class RotationYear(CamelModel):
    afgrode_kode: int
    afgrode_navn: str
    udlaeg_kode: int | None = None
    udlaeg_navn: str | None = None


class RotationCandidateYearResult(CamelModel):
    year: RotationYear
    leaching_kg_n_ha: float
    leaching_detail: dict
    db_kr_ha: float
    db_detail: dict
    # Nøgletal for the "nøgletal" layer in the mark's calculation walkthrough
    # (see the old app). Already calculated by compute_n_inputs, these were
    # previously discarded after the NLES5/DB call and not exposed to the UI.
    # Husdyrgødning consists of a utilized/mineral part (counts toward the norm,
    # like handelsgødning) and an organically bound part (does not count toward
    # the norm but contributes to NLES5 udvaskning through G0/G1/G2).
    forfrugtsvaerdi_kgn_ha: float = 0.0
    tildelt_husdyrgodning_udnyttet_kgn_ha: float = 0.0
    tildelt_handelsgodning_kgn_ha: float = 0.0
    husdyrgodning_organisk_bundet_kgn_ha: float = 0.0
    # The part of the crop's own N, in the figures above, that was spread the
    # autumn before. It enters NLES5 as the MNCA of the year before this one.
    autumn_allocated_kg_n_ha: float = 0.0
    # Tonnage overview (streamlit_app.py's "Reference — ton-overblik"): the
    # norm-limited quantity of husdyrgødning allocated at this rotation position
    # (the position's utilized N from husdyrgødning divided by the gødning's N
    # content in kg N/tonne). It may vary by position because the afgrøde norm
    # caps the allocation; the scenarie's "Maks tilladt udnyttet N" setting is
    # an upper limit, not a fixed applied quantity. This reporting value has no
    # calculation effect and is intended for later use as an optimization
    # parameter (minimum/maximum tonnes of gødning used per year).
    husdyrgodning_ton_pr_ha: float = 0.0
    # The afgrøde's full Bilag 1 N norm (kg N/ha), before deducting
    # forfrugtsværdi and before the N-norm% reduction. None when the afgrøde has
    # no norm in the dataset (e.g. an administrative area type). n_norm_pct is
    # the level to which the scenarie actually applies gødning (e.g. "80" = 80%
    # of the norm), matching candidate.ref.n_norm_pct but stored as a number for
    # direct display ("100% gødet til norm"/"80% gødet til norm").
    afgrode_norm_kgn_ha: float | None = None
    n_norm_pct: float = 100.0

    @property
    def udnyttet_n_kgn_ha(self) -> float:
        """Utilised N this year (kg N/ha): husdyrgødning's utilised part plus handelsgødning.

        This is what the økologisk arealstøtte's ceiling on the average
        utilised N per ha harmoniareal counts. The organically bound part of
        the husdyrgødning does not count toward it.
        """
        return self.tildelt_husdyrgodning_udnyttet_kgn_ha + self.tildelt_handelsgodning_kgn_ha

    @property
    def fen_fe_ha(self) -> float:
        """Foderenheder per ha in this year, the same rule as the candidate's avg_fen.

        Only afgrøder whose udbytte is measured in FE/ha produce foderenheder.
        The compact optimizer input stores this value, since it omits db_detail.
        """
        if self.db_detail.get("udbytteenhed") != "FE/ha":
            return 0.0
        return self.db_detail.get("udbytte") or 0.0


class RotationPositionOverride(CamelModel):
    """Manual hovedafgrøde/udlæg override in one position (0-7) of an
    otherwise library-generated rotation; see Phase 10 (live calculation).

    udlaeg_kode/udlaeg_navn are optional: when udlaeg_set is false (the
    default), the position retains whatever udlæg the library rotation
    already had there (unchanged behavior). Setting udlaeg_set=true replaces
    it with udlaeg_kode/udlaeg_navn as given, including null/null for "intet
    udlæg" chosen in the picker. udlaeg_navn is supplied by the caller (the
    picker's own label) rather than re-derived server-side, since some udlæg
    codes (fx bridge_v2.py's _MELLEMAFGROEDE_UDLAEG_KODER/
    _TIDLIG_SAANING_UDLAEG_KODER) are virkemiddel markers, not real
    afgrødekoder, and have no entry to look a name up from.
    """

    position: int = Field(ge=0, le=7)
    afgrode_kode: int
    udlaeg_kode: int | None = None
    udlaeg_navn: str | None = None
    udlaeg_set: bool = False


class RotationCandidateEvaluation(CamelModel):
    ref: RotationCandidateRef
    active_len: int
    years: list[RotationCandidateYearResult]
    # The unscored end of an expanded rotation still matters for eligibility,
    # rotation limits and the crop following the last displayed harvest.
    continuation_codes: tuple[int, ...] = Field(default=(), exclude_if=lambda codes: not codes)
    avg_leaching_kg_n_ha: float
    avg_db_kr_ha: float
    avg_fen: float
    base_ref: RotationCandidateRef | None = None
    overrides: list[RotationPositionOverride] = Field(default_factory=list)
    start_year: int = 1

    @property
    def rotation_codes(self) -> tuple[int, ...]:
        scored = tuple(y.year.afgrode_kode for y in self.years[: self.active_len])
        return scored + self.continuation_codes


class SimulationFieldCandidates(CamelModel):
    """Transient alternatives for one field, generated in the optimization worker."""

    field_id: str
    jbnr: int
    candidates: list[RotationCandidateEvaluation]
    # The mark's own actual 2025/26 history (afgrøde + historical N input; see
    # historisk_goedning.real_history_lookback), carried in memory to seed
    # the future years' nitrogen lookback.
    real_history: dict[str, dict] | None = None
