"""Farm-wide cap on distinct rotations containing more than one main crop."""

from collections import defaultdict
from collections.abc import Iterable
from dataclasses import dataclass

from ortools.sat.python import cp_model

from app.domain.optimization import OptimizationInfeasibleError
from optimizer.models import (
    OptimizationInput,
    RotationOption,
    YearlyOptimizationInput,
    YearlyRotationOption,
)
from optimizer.stop import check_stop


@dataclass(frozen=True)
class RotationGroup:
    flag: int
    choices: tuple[int, ...]


def counted_rotation(candidate_id: str, crop_codes: Iterable[int]) -> str | None:
    codes = iter(crop_codes)
    first = next(codes, None)
    if any(code != first for code in codes):
        # Candidate IDs start with the rotation group; shifts, overrides,
        # variants and N levels only change the remainder.
        return candidate_id.partition(":")[0]
    return None


def option_rotation(option: RotationOption | YearlyRotationOption) -> str | None:
    # A single crop in the planning window need not be a single-crop rotation.
    if option.candidate is not None:
        return counted_rotation(option.id, option.candidate.rotation_codes)
    return counted_rotation(option.id, (year.afgrode_kode for year in option.years))


def add_rotation_limit(
    model: cp_model.CpModel,
    input: OptimizationInput | YearlyOptimizationInput,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
) -> dict[str, RotationGroup]:
    """Add the cap and return switchable rotation flags for neighborhood searches."""
    limit = input.constraints.max_distinct_rotations
    if limit is None:
        return {}
    fixed = {f.counted_rotation for f in input.fixed_fields if f.counted_rotation is not None}
    remaining = limit - len(fixed)
    if remaining < 0:
        raise OptimizationInfeasibleError(
            f"De fastlagte marker bruger allerede {len(fixed)} forskellige sædskifter "
            f"med flere hovedafgrøder. Grænsen for bedriften er {limit}."
        )
    if remaining >= len(input.fields):
        return {}

    # Each field selects exactly one option, so a single inequality can link
    # all of its countable variants of a rotation to the same farm-wide flag.
    by_rotation: dict[str, list[list[cp_model.IntVar]]] = defaultdict(list)
    for field in input.fields:
        check_stop()
        by_field_rotation: dict[str, list[cp_model.IntVar]] = defaultdict(list)
        for option in field.options:
            rotation = option_rotation(option)
            if rotation is not None and rotation not in fixed:
                by_field_rotation[rotation].append(choice_vars[field.id, option.key])
        for rotation, choices in by_field_rotation.items():
            by_rotation[rotation].append(choices)

    if len(by_rotation) <= remaining:
        return {}
    flags = {}
    for rotation, field_choices in by_rotation.items():
        check_stop()
        flag = model.new_bool_var(f"rotation_{rotation}")
        flags[rotation] = flag
        for choices in field_choices:
            model.add(sum(choices) <= flag)
    model.add(sum(flags.values()) <= remaining).with_name(
        f"højst {limit} forskellige sædskifter med flere hovedafgrøder på bedriften"
    )
    if not remaining:
        return {}
    return {
        rotation: RotationGroup(
            flag.index, tuple(x.index for field in by_rotation[rotation] for x in field)
        )
        for rotation, flag in flags.items()
    }
