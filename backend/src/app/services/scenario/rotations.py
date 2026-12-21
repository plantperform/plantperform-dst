"""Manual rotation editing and summaries shared by the API and optimizer."""

from dataclasses import dataclass

from app.data import repository
from app.domain.field import FieldRecord, UpdateFieldRequest
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationPositionOverride,
)
from app.services.rotations.custom import with_simulation_rotations
from app.services.scenario import candidate_evaluator


@dataclass(frozen=True)
class YearlySummaryEntry:
    year: int
    total_n_load_kg: float
    total_db2: float
    total_fen: float
    field_count: int


def selected_locked_candidate(
    field: FieldRecord,
    candidates: list[RotationCandidateEvaluation],
) -> RotationCandidateEvaluation | None:
    allowed = set(field.allowed_rotation_ids)
    if field.rotation_id in allowed:
        return next((c for c in candidates if c.ref.to_id() == field.rotation_id), None)
    return next((c for c in candidates if c.ref.to_id() in allowed), None)


class ManualRotationNotFoundError(Exception):
    """The simulering, mark, or its stored candidate set (jbnr source) is missing."""


@with_simulation_rotations
def evaluate_manual_rotation(
    simulation, field, context, base_ref, overrides, start_year, *, crop_rule=None
):
    return candidate_evaluator.evaluate_with_overrides(
        base_ref,
        overrides,
        start_year=start_year,
        crop_rule=crop_rule,
        **candidate_evaluator.evaluation_args(
            simulation, field.imk_id, context.jbnr, context.real_history, context.soil_data
        ),
    )


def apply_manual_rotation(
    farm_id: str,
    simulation_id: str,
    field_id: str,
    base_ref: RotationCandidateRef,
    overrides: list[RotationPositionOverride],
    email: str,
    start_year: int = 1,
) -> FieldRecord | None:
    """Apply a Phase 10 "Rediger manuelt" adjustment to a mark's rotation.

    Recalculate from base_ref plus any single-position overrides, store the
    result as an additional replaceable candidate on the mark, and write it
    back exactly as "Optimér" would, with the same area/retention scaling as
    _build_options. Lock the mark to this choice through allowed_rotation_ids
    so a later "Optimér" run cannot overwrite the manual adjustment until the
    user unlocks it.
    """
    simulation = repository.get_simulation(farm_id, simulation_id, email)
    field = repository.get_simulation_field(farm_id, simulation_id, field_id, email)
    if simulation is None or field is None:
        raise ManualRotationNotFoundError

    candidates_row = repository.get_simulation_field_context(
        farm_id,
        simulation_id,
        field_id,
        email,
    )
    if candidates_row is None:
        raise ManualRotationNotFoundError

    candidate = evaluate_manual_rotation(
        simulation, field, candidates_row, base_ref, overrides, start_year,
        crop_rule=simulation.optimization_settings.crop_rule_for(field),
    )
    if candidate is None:
        return None

    rotation_id = candidate.ref.to_id()
    return repository.save_manual_rotation(
        farm_id,
        simulation_id,
        field_id,
        candidate,
        UpdateFieldRequest(
            crop_rotation=[y.year for y in candidate.years[: candidate.active_len]],
            rotation_id=rotation_id,
            **repository._candidate_figures(field, candidate),
            allowed_rotation_ids=[rotation_id],
        ),
        email,
        simulation.revision,
    )


def compute_yearly_summary(
    farm_id: str,
    simulation_id: str,
    email: str,
) -> tuple[YearlySummaryEntry, ...] | None:
    """Summarize annual udledning, DB2, and foderenheder for optimized marks.

    udledning is retention-corrected and counts only kvotegivende marker, the
    same marker the udledning caps apply to; DB2 and foderenheder count every
    mark. Each year is a position in the individual mark's own rotation cycle.
    The result feeds the "Årsoversigt" strip at the top of the Liste-visning.
    Marker without a winning candidate, which have not yet been optimized, do
    not contribute. Rotations shorter than those of other marker contribute
    only to the years they actually cover; field_count shows how many marker
    have data for each year.
    """
    selected = repository.selected_evaluations(farm_id, simulation_id, email)
    if selected is None:
        return None
    fields, candidates_by_field_id = selected

    totals: dict[int, dict[str, float]] = {}
    for field in fields:
        if field.rotation_id is None:
            continue
        candidate = candidates_by_field_id.get(field.id)
        if candidate is None:
            continue

        area = field.beregningsareal_ha
        retention_factor = 1 - (field.retention or 0) / 100
        for index, year_result in enumerate(candidate.years[: candidate.active_len]):
            bucket = totals.setdefault(
                index + 1,
                {"n_load": 0.0, "db2": 0.0, "fen": 0.0, "count": 0},
            )
            # A non-kvotegivende mark draws on no udledningskvote, so its
            # leaching must not be summed into the udledning shown against it.
            if field.kvotegivende:
                bucket["n_load"] += year_result.leaching_kg_n_ha * area * retention_factor
            bucket["db2"] += year_result.db_kr_ha * area
            if year_result.db_detail.get("udbytteenhed") == "FE/ha":
                bucket["fen"] += (year_result.db_detail.get("udbytte") or 0.0) * area
            bucket["count"] += 1

    return tuple(
        YearlySummaryEntry(
            year=year,
            total_n_load_kg=data["n_load"],
            total_db2=data["db2"],
            total_fen=data["fen"],
            field_count=int(data["count"]),
        )
        for year, data in sorted(totals.items())
    )
