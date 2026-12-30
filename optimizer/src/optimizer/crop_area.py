"""Area constraints on crops and virkemidler for the average and yearly rotation models."""

from collections import defaultdict
from collections.abc import Callable, Sequence

from ortools.sat.python import cp_model

from app.domain.optimization import START_CALENDAR_YEAR
from app.domain.rotation_candidate import RotationYear
from app.domain.simulation import CropAreaLimit
from optimizer.infeasibility import number
from optimizer.models import (
    FixedFieldContribution,
    FixedYearlyFieldContribution,
    OptimizationInput,
    UdlaegAreaLimit,
    YearlyOptimizationInput,
    YearlyRotationOption,
    scale,
)
from optimizer.stop import check_stop

AreaLimit = CropAreaLimit | UdlaegAreaLimit
FixedField = FixedFieldContribution | FixedYearlyFieldContribution


def add_crop_area_limits(
    model: cp_model.CpModel,
    input: OptimizationInput | YearlyOptimizationInput,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
) -> None:
    _add_area_limits(
        model,
        input,
        choice_vars,
        [
            (limit, frozenset({limit.afgrode_kode}), f"afgrødekode {limit.afgrode_kode}")
            for limit in input.constraints.crop_area_limits
        ],
        code_of_year=lambda planned: planned.afgrode_kode,
        codes_of_fixed=lambda fixed: fixed.crop_codes_by_year,
    )


def add_udlaeg_area_limits(
    model: cp_model.CpModel,
    input: OptimizationInput | YearlyOptimizationInput,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
) -> None:
    """Hold the area with each limited virkemiddel, counted as a crop's area is."""
    _add_area_limits(
        model,
        input,
        choice_vars,
        [(limit, limit.udlaeg_koder, limit.navn) for limit in input.constraints.udlaeg_area_limits],
        code_of_year=lambda planned: planned.udlaeg_kode,
        codes_of_fixed=lambda fixed: fixed.udlaeg_koder_by_year,
    )


def _add_area_limits(
    model: cp_model.CpModel,
    input: OptimizationInput | YearlyOptimizationInput,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
    # Each limit with the codes that count toward it and its name in a conflict.
    limits: Sequence[tuple[AreaLimit, frozenset[int], str]],
    code_of_year: Callable[[RotationYear], int | None],
    codes_of_fixed: Callable[[FixedField], Sequence[int | None]],
) -> None:
    if not limits:
        return
    yearly = isinstance(input, YearlyOptimizationInput)
    areas: list[list[int | cp_model.LinearExpr]] = [
        [0] * input.planning_years for _ in limits
    ]
    limits_by_code: dict[int, list[int]] = defaultdict(list)
    for index, (_, codes, _) in enumerate(limits):
        for code in codes:
            limits_by_code[code].append(index)

    def count_rotation(
        codes: Sequence[int | None], field_area: int | cp_model.LinearExpr
    ) -> None:
        # Standard options store a repeating cycle. Yearly options already
        # contain the crop for each calendar year, including the chosen shift.
        if not yearly and not codes:
            return
        for year in range(input.planning_years):
            position = year if yearly else year % len(codes)
            for index in limits_by_code.get(codes[position], ()):
                areas[index][year] += field_area

    for fixed in input.fixed_fields:
        count_rotation(codes_of_fixed(fixed), scale(fixed.area_ha))
    for field in input.fields:
        check_stop()
        area = scale(field.area_ha)
        for option in field.options:
            if isinstance(option, YearlyRotationOption):
                planned = [result.year for result in option.candidate.years]
            else:
                planned = option.years
            count_rotation(
                [code_of_year(year) for year in planned],
                area * choice_vars[field.id, option.key],
            )

    for (limit, _, subject), annual_areas in zip(limits, areas, strict=True):
        if yearly:
            for year, area in enumerate(annual_areas):
                _apply_bounds(model, limit, area, f"{subject} i {START_CALENDAR_YEAR + year}")
        else:
            # Compare totals on both sides to keep the period average exact.
            _apply_bounds(
                model,
                limit,
                sum(annual_areas),
                f"{subject} i gennemsnit",
                years=input.planning_years,
            )


def _apply_bounds(
    model: cp_model.CpModel,
    limit: AreaLimit,
    area: int | cp_model.LinearExpr,
    # What is limited and when, e.g. "afgrødekode 11 i 2027".
    subject: str,
    years: int = 1,
) -> None:
    if limit.min_area_ha is not None:
        model.Add(area >= scale(limit.min_area_ha) * years).with_name(
            f"mindst {number(limit.min_area_ha)} ha med {subject}"
        )
    if limit.max_area_ha is not None:
        model.Add(area <= scale(limit.max_area_ha) * years).with_name(
            f"højst {number(limit.max_area_ha)} ha med {subject}"
        )
