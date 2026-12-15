"""Crop-area constraints for the average and yearly rotation models."""

from collections.abc import Sequence

from ortools.sat.python import cp_model

from app.domain.optimization import NUM_YEARS
from app.domain.simulation import CropAreaLimit
from app.services.scenario.candidate_evaluator import START_CALENDAR_YEAR
from optimizer.infeasibility import number
from optimizer.models import OptimizationInput, YearlyOptimizationInput, YearlyRotationOption, scale
from optimizer.stop import check_stop


def add_crop_area_limits(
    model: cp_model.CpModel,
    input: OptimizationInput | YearlyOptimizationInput,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
) -> None:
    limits = input.constraints.crop_area_limits
    if not limits:
        return
    yearly = isinstance(input, YearlyOptimizationInput)
    areas: dict[int, list[int | cp_model.LinearExpr]] = {
        limit.afgrode_kode: [0] * NUM_YEARS for limit in limits
    }

    def count_rotation(crop_codes: Sequence[int], field_area: int | cp_model.LinearExpr) -> None:
        # Standard options store a repeating cycle. Yearly options already
        # contain the crop for each calendar year, including the chosen shift.
        if not yearly and not crop_codes:
            return
        for year in range(NUM_YEARS):
            position = year if yearly else year % len(crop_codes)
            code = crop_codes[position]
            if code in areas:
                areas[code][year] += field_area

    for fixed in input.fixed_fields:
        count_rotation(fixed.crop_codes_by_year, scale(fixed.area_ha))
    for field in input.fields:
        check_stop()
        area = scale(field.area_ha)
        for option in field.options:
            if isinstance(option, YearlyRotationOption):
                crops = [result.year.afgrode_kode for result in option.candidate.years]
            else:
                crops = [year.afgrode_kode for year in option.years]
            count_rotation(crops, area * choice_vars[field.id, option.key])

    for limit in limits:
        annual_areas = areas[limit.afgrode_kode]
        if yearly:
            for year, area in enumerate(annual_areas):
                _apply_bounds(model, limit, area, f"i {START_CALENDAR_YEAR + year}")
        else:
            # Compare totals on both sides to keep the eight-year average exact.
            _apply_bounds(model, limit, sum(annual_areas), "i gennemsnit", years=NUM_YEARS)


def _apply_bounds(
    model: cp_model.CpModel,
    limit: CropAreaLimit,
    area: int | cp_model.LinearExpr,
    period: str,
    years: int = 1,
) -> None:
    description = f"ha med afgrødekode {limit.afgrode_kode} {period}"
    if limit.min_area_ha is not None:
        model.Add(area >= scale(limit.min_area_ha) * years).with_name(
            f"mindst {number(limit.min_area_ha)} {description}"
        )
    if limit.max_area_ha is not None:
        model.Add(area <= scale(limit.max_area_ha) * years).with_name(
            f"højst {number(limit.max_area_ha)} {description}"
        )
