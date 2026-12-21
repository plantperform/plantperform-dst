from collections import defaultdict
from dataclasses import dataclass

from app.domain.field import FieldRecord
from app.domain.optimization import NUM_YEARS
from app.domain.rotation_candidate import RotationCandidateEvaluation
from app.services.scenario import rotations


@dataclass(frozen=True)
class CropAreaRange:
    afgrode_kode: int
    min_average_ha: float
    max_average_ha: float
    min_ha_by_year: tuple[float, ...]
    max_ha_by_year: tuple[float, ...]
    yearly_max_average_ha: float


def _codes_by_year(
    candidate: RotationCandidateEvaluation,
    planning_years: int,
    start: int = 0,
) -> tuple[int, ...]:
    active = candidate.rotation_codes
    if not active:
        return ()
    return tuple(active[(start + year) % len(active)] for year in range(planning_years))


def _shifted_codes_by_year(
    candidate: RotationCandidateEvaluation,
    planning_years: int,
) -> list[tuple[int, ...]]:
    return [
        _codes_by_year(candidate, planning_years, start) for start in range(candidate.active_len)
    ]


def crop_area_ranges(
    fields: list[FieldRecord],
    candidates_by_field_id: dict[str, list[RotationCandidateEvaluation]],
    planning_years: int = NUM_YEARS,
) -> list[CropAreaRange]:
    min_average: dict[int, float] = defaultdict(float)
    max_average: dict[int, float] = defaultdict(float)
    min_by_year: dict[int, list[float]] = defaultdict(lambda: [0.0] * planning_years)
    max_by_year: dict[int, list[float]] = defaultdict(lambda: [0.0] * planning_years)
    yearly_max_average: dict[int, float] = defaultdict(float)

    for field in fields:
        candidates = candidates_by_field_id.get(field.id, [])
        locked = bool(field.allowed_rotation_ids)
        if locked:
            selected = rotations.selected_locked_candidate(field, candidates)
            sequences = [_codes_by_year(selected, planning_years)] if selected is not None else []
            shifted = sequences
        else:
            sequences = [_codes_by_year(candidate, planning_years) for candidate in candidates]
            shifted = [
                sequence
                for candidate in candidates
                for sequence in _shifted_codes_by_year(candidate, planning_years)
            ]
        sequences = [sequence for sequence in sequences if sequence]
        if not sequences:
            continue

        # The same area the optimizer counts an afgrøde's hectares in.
        area = field.beregningsareal_ha
        # A crop outside the unshifted window may be reachable at a later start.
        for code in {code for sequence in shifted for code in sequence}:
            counts = [sequence.count(code) for sequence in sequences]
            min_average[code] += area * min(counts) / planning_years
            max_average[code] += area * max(counts) / planning_years
            yearly_max_average[code] += (
                area * max(sequence.count(code) for sequence in shifted) / planning_years
            )
            for year in range(planning_years):
                if any(sequence[year] == code for sequence in shifted):
                    max_by_year[code][year] += area
                if all(sequence[year] == code for sequence in shifted):
                    min_by_year[code][year] += area

    return [
        CropAreaRange(
            afgrode_kode=code,
            min_average_ha=min_average[code],
            max_average_ha=max_average[code],
            min_ha_by_year=tuple(min_by_year[code]),
            max_ha_by_year=tuple(max_by_year[code]),
            yearly_max_average_ha=yearly_max_average[code],
        )
        for code in sorted(max_average)
    ]
