"""A fractional whole-farm allocation for starting the yearly feed-constrained search."""

import math
import time
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from itertools import chain

from ortools.linear_solver import pywraplp

from app.domain.optimization import OptimizationInfeasibleError
from optimizer.infeasibility import number
from optimizer.models import (
    SCALE,
    YearlyFieldInput,
    YearlyOptimizationInput,
    YearlyRotationOption,
    scale,
)

# GLOP works in millions of FEN and thousands of kg N. The proof uses the
# original scaled integers, including CP-SAT's rounding per field and year.
_FEED_UNIT = SCALE * 1_000_000
_NITROGEN_UNIT = SCALE * 1000


@dataclass
class _Limit:
    constraint: pywraplp.Constraint
    rhs: int
    unit: int


def _certified_feed_bound(
    fields: tuple[YearlyFieldInput, ...],
    planning_years: int,
    rows: list[_Limit],
    coefficients: Callable[[YearlyFieldInput, YearlyRotationOption], Iterable[tuple[int, int]]],
    deadline: float,
) -> int | None:
    """Upper bound in scaled FEN, independent of GLOP's numerical tolerances."""
    # Sum the original inequalities with nonnegative integer weights. Subtract
    # the cheapest weighted column of each field (its shares must sum to one).
    # The remaining RHS bounds the worst year's feed times its total weight.
    weights = []
    for row in rows:
        price = row.constraint.dual_value() * _FEED_UNIT / row.unit * 1_000_000
        if not math.isfinite(price):
            return None
        weights.append(max(0, round(price)))
    feed_weight = sum(weights[:planning_years])
    if not feed_weight:
        return None
    rhs = sum(p * row.rhs for p, row in zip(weights, rows, strict=True))
    for field in fields:
        if time.monotonic() >= deadline:
            return None
        rhs -= min(
            sum(weights[row] * v for row, v in coefficients(field, option))
            for option in field.options
        )
    return rhs // feed_weight


def fractional_feed_hint(input: YearlyOptimizationInput, deadline: float) -> dict[str, str] | None:
    """Maximize the worst year's FEN with the same field fractions across all planning years.

    Crop area and non-traded catchment caps hold here. The integer search checks
    the other rules (including trades) and verifies every whole-field choice.
    """
    minimum = input.constraints.min_fen
    if not minimum or not input.fields or time.monotonic() >= deadline:
        return None
    lp = pywraplp.Solver.CreateSolver("GLOP")
    if lp is None:
        return None
    worst_year = lp.NumVar(-lp.infinity(), lp.infinity(), "worst_year")
    lp.Maximize(worst_year)
    lp.SetSolverSpecificParametersAsString("use_dual_simplex: true")
    years = range(input.planning_years)
    rows = []

    def upper_bound(rhs: int, unit: int) -> int:
        index = len(rows)
        rows.append(_Limit(lp.RowConstraint(-lp.infinity(), rhs / unit, ""), rhs, unit))
        return index

    for y in years:
        fixed_feed = sum(scale(f.fen_by_year[y]) for f in input.fixed_fields)
        row = upper_bound(fixed_feed, _FEED_UNIT)
        rows[row].constraint.SetCoefficient(worst_year, 1)

    area_rows = [{} for _ in years]
    for limit in input.constraints.crop_area_limits:
        for y in years:
            fixed_area = sum(
                scale(f.area_ha)
                for f in input.fixed_fields
                if f.crop_codes_by_year[y] == limit.afgrode_kode
            )
            terms = []
            if limit.min_area_ha is not None:
                terms.append((upper_bound(fixed_area - scale(limit.min_area_ha), SCALE), -1))
            if limit.max_area_ha is not None:
                terms.append((upper_bound(scale(limit.max_area_ha) - fixed_area, SCALE), 1))
            area_rows[y][limit.afgrode_kode] = terms

    nitrogen_rows = {}
    eligible = {f.kystvand_id for f in chain(input.fields, input.fixed_fields) if f.kvotegivende}
    traded = {trade.kystvand_id for trade in input.constraints.quota_trades}
    for catchment, caps in input.constraints.max_n_load_by_kystvandopland_and_year.items():
        if catchment not in eligible or catchment in traded:
            continue
        terms = []
        for y, cap in enumerate(caps):
            if cap is not None:
                fixed_load = sum(
                    scale(f.n_load_by_year[y])
                    for f in input.fixed_fields
                    if f.kvotegivende and f.kystvand_id == catchment
                )
                terms.append((y, upper_bound(scale(cap) - fixed_load, _NITROGEN_UNIT)))
        nitrogen_rows[catchment] = terms

    def coefficients(field: YearlyFieldInput, option: YearlyRotationOption):
        for y in years:
            yield y, -scale(option.fen_by_year[y])
        if input.constraints.crop_area_limits:
            for y in years:
                code = option.candidate.years[y].year.afgrode_kode
                for row, sign in area_rows[y].get(code, ()):
                    yield row, sign * scale(field.area_ha)
        if field.kvotegivende:
            for y, row in nitrogen_rows.get(field.kystvand_id, ()):
                yield row, scale(option.n_load_by_year[y])

    shares = []
    for field in input.fields:
        field_shares = []
        whole_field = lp.RowConstraint(1, 1, "")
        for i, option in enumerate(field.options):
            if i % 256 == 0 and time.monotonic() >= deadline:
                return None
            share = lp.NumVar(0, 1, "")
            whole_field.SetCoefficient(share, 1)
            for row, value in coefficients(field, option):
                if value:
                    limit = rows[row]
                    limit.constraint.SetCoefficient(share, value / limit.unit)
            field_shares.append(share)
        shares.append(field_shares)

    millis = int(1000 * (deadline - time.monotonic()))
    if millis <= 0:
        return None
    lp.SetTimeLimit(millis)
    if lp.Solve() != lp.OPTIMAL:
        return None

    required = scale(minimum)
    if worst_year.solution_value() * _FEED_UNIT < required:
        highest = _certified_feed_bound(
            input.fields, input.planning_years, rows, coefficients, deadline
        )
        if highest is not None and highest < required:
            raise OptimizationInfeasibleError(
                "Med de valgte sædskifter og grænser kan bedriften højst opnå "
                f"{number(highest / SCALE)} foderenheder i det svageste år. Der mangler "
                f"mindst {number((required - highest) / SCALE)} foderenheder."
            )

    hint = {}
    for field, xs in zip(input.fields, shares, strict=True):
        if time.monotonic() >= deadline:
            return None
        largest_share = max(range(len(xs)), key=lambda i: xs[i].solution_value())
        hint[field.id] = field.options[largest_share].key
    return hint
