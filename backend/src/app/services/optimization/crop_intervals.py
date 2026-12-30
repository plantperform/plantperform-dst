"""Minimum years between crops of one group on a mark (afgrødeafstand).

A CropIntervalRule says that a planned year with a crop from its group must
lie at least `min_years` calendar years after the mark's last reported year
with one: kartofler reported in 2025 block kartofler in 2027 and 2028 under a
rule with min_years 4. Only the mark's history before the plan counts; the
planned years of a sædskifte are not checked against each other, since the
sædskifte's own order is the user's choice.

The functions here are pure: the orchestrator decides what to do with a
conflict (drop the candidate, or shift the sædskifte's start year so the
conflicting crop lands later), and the API only stores the rules.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass

from app.domain.optimization import NUM_YEARS, START_CALENDAR_YEAR
from app.domain.simulation import CropIntervalRule

CropHistory = Mapping[str, int | None]


@dataclass(frozen=True)
class IntervalConflict:
    """Two years too close together for one rule, in calendar years."""

    rule: CropIntervalRule
    year: int
    previous_year: int
    afgrode_kode: int
    previous_afgrode_kode: int


def _group_index(rules: Iterable[CropIntervalRule]) -> dict[int, CropIntervalRule]:
    return {code: rule for rule in rules for code in rule.afgrode_koder}


def interval_conflicts(
    plan_codes: Sequence[int | None],
    crop_history: CropHistory | None,
    rules: Sequence[CropIntervalRule],
    start_year: int = START_CALENDAR_YEAR,
) -> list[IntervalConflict]:
    """Return every planned year too close to the mark's reported history.

    `plan_codes` holds the hovedafgrøde per planning year from `start_year`
    on; `crop_history` maps calendar years ("2026") to reported codes. Only
    history years before `start_year` are looked back at; a year missing from
    the history, or without a crop, never conflicts. The earliest breach for
    each planned year is reported.
    """
    if not rules:
        return []
    by_code = _group_index(rules)
    plan_by_year = {start_year + i: code for i, code in enumerate(plan_codes)}
    history = crop_history or {}

    def code_for(year: int) -> int | None:
        if year >= start_year:
            return None
        value = history.get(str(year))
        return int(value) if value is not None else None

    conflicts: list[IntervalConflict] = []
    for year, code in plan_by_year.items():
        rule = by_code.get(code) if code is not None else None
        if rule is None:
            continue
        for back in range(rule.min_years - 1, 0, -1):
            previous_year = year - back
            previous = code_for(previous_year)
            if previous is not None and by_code.get(previous) is rule:
                conflicts.append(IntervalConflict(rule, year, previous_year, code, previous))
                break
    return conflicts


def shifted_plan_codes(
    cycle_codes: Sequence[int | None], shift: int, num_years: int = NUM_YEARS
) -> list[int | None]:
    """Lay a cyclic rotation over the planning years from one-based start year `shift`.

    Matches saedskifte_library.generate_rotation: position `shift - 1` of the
    cycle becomes the first planning year.
    """
    if not cycle_codes:
        return [None] * num_years
    start = (shift - 1) % len(cycle_codes)
    return [cycle_codes[(start + index) % len(cycle_codes)] for index in range(num_years)]


def compatible_shifts(
    cycle_codes: Sequence[int | None],
    shift_count: int,
    crop_history: CropHistory | None,
    rules: Sequence[CropIntervalRule],
) -> list[int]:
    """Return the start years (1..shift_count) whose plan keeps every rule, in order."""
    return [
        shift
        for shift in range(1, shift_count + 1)
        if not interval_conflicts(shifted_plan_codes(cycle_codes, shift), crop_history, rules)
    ]


def describe_conflict(conflict: IntervalConflict, name_for: Mapping[int, str] | None = None) -> str:
    """Return a Danish one-liner such as "kartofler i 2025 og igen i 2027 (mindst 4 år)"."""
    names = name_for or {}
    previous = names.get(conflict.previous_afgrode_kode, str(conflict.previous_afgrode_kode))
    current = names.get(conflict.afgrode_kode, str(conflict.afgrode_kode))
    if previous == current:
        crops = previous
    else:
        crops = f"{previous} og {current}"
    return (
        f"{crops} i {conflict.previous_year} og igen i {conflict.year} "
        f"(mindst {conflict.rule.min_years} år imellem)"
    )
