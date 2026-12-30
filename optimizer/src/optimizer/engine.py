import logging
import math
import time
from collections import defaultdict
from collections.abc import Mapping

from ortools.sat.python import cp_model

from optimizer.crop_area import add_crop_area_limits, add_udlaeg_area_limits
from optimizer.infeasibility import catchment_label, number
from optimizer.models import (
    RELATIVE_GAP_LIMIT,
    AssignedRotation,
    OptimizationInput,
    OptimizationOutput,
)
from optimizer.rotation_limit import add_rotation_limit
from optimizer.rotation_trials import search_rotation_trials, use_rotation_trials
from optimizer.search import ProgressReporter, objective_gap_pct, search, set_rotation_hint
from optimizer.stop import check_stop

SCALE = 1000
logger = logging.getLogger(__name__)


def _scale(value: float) -> int:
    return round(value * SCALE)


def _ceil_scale(value: float) -> int:
    """Scale up, so that rounding can never let a ceiling be exceeded."""
    return math.ceil(round(value * SCALE, 6))


def solve(
    input: OptimizationInput,
    *,
    model: cp_model.CpModel | None = None,
    require_solution: bool = False,
    hint: Mapping[str, str] | None = None,
    on_progress: ProgressReporter | None = None,
) -> OptimizationOutput:
    started = time.monotonic()
    if model is None:
        model = cp_model.CpModel()
    choice_vars: dict[tuple[str, str], cp_model.IntVar] = {}

    for field in input.fields:
        check_stop()
        field_choice_vars = []
        for option in field.options:
            variable = model.NewBoolVar(f"field_{field.id}_option_{option.key}")
            choice_vars[(field.id, option.key)] = variable
            field_choice_vars.append(variable)
        model.Add(sum(field_choice_vars) == 1)

    db2_terms = []
    kvotegivende_n_load_terms_by_kystvand: dict[int | None, list] = defaultdict(list)
    fen_terms = []
    for field in input.fields:
        check_stop()
        for option in field.options:
            variable = choice_vars[(field.id, option.key)]
            db2_terms.append(_scale(option.db2) * variable)
            if field.kvotegivende:
                kvotegivende_n_load_terms_by_kystvand[field.kystvand_id].append(
                    _scale(option.n_load) * variable
                )
            fen_terms.append(_scale(option.fen) * variable)

    # Locked marks are not decision variables - there is nothing to choose -
    # but their already-decided contribution still counts toward the
    # kystvandopland cap and the FEN/DB2 totals, so it is added as a plain
    # constant alongside the CP-SAT terms above.
    fixed_db2_total = 0
    fixed_fen_total = 0
    fixed_n_load_by_kystvand: dict[int | None, int] = defaultdict(int)
    for fixed in input.fixed_fields:
        fixed_db2_total += _scale(fixed.db2)
        fixed_fen_total += _scale(fixed.fen)
        if fixed.kvotegivende:
            fixed_n_load_by_kystvand[fixed.kystvand_id] += _scale(fixed.n_load)
    for kystvand_id, amount in fixed_n_load_by_kystvand.items():
        kvotegivende_n_load_terms_by_kystvand[kystvand_id].append(amount)

    total_db2 = sum(db2_terms) + fixed_db2_total
    kvotegivende_n_load_by_kystvand = {
        kystvand_id: sum(terms)
        for kystvand_id, terms in kvotegivende_n_load_terms_by_kystvand.items()
    }
    total_fen = sum(fen_terms) + fixed_fen_total
    constraints = input.constraints

    add_crop_area_limits(model, input, choice_vars)
    rotation_groups = add_rotation_limit(model, input, choice_vars)
    add_udlaeg_area_limits(model, input, choice_vars)

    for kystvand_id, cap in constraints.max_n_load_by_kystvandopland.items():
        n_load_for_kystvand = kvotegivende_n_load_by_kystvand.get(kystvand_id)
        if cap is not None and n_load_for_kystvand is not None:
            model.Add(n_load_for_kystvand <= _scale(cap)).with_name(
                f"udledning på højst {number(cap)} kg N "
                f"for {catchment_label(kystvand_id)} i gennemsnit"
            )

    # The farm's average utilised N per ha harmoniareal is its total utilised N
    # over its total harmoniareal, so staying at or under the ceiling means
    # that the sum of (N - ceiling * harmoniareal) over all marks is at most 0.
    # One mark may therefore exceed the ceiling if the others stay below it.
    ceiling = constraints.max_udnyttet_n_per_harmoni_ha
    if ceiling is not None:
        chosen_excess = sum(
            _ceil_scale(option.udnyttet_n - ceiling * option.harmoni_area_ha)
            * choice_vars[(field.id, option.key)]
            for field in input.fields
            for option in field.options
        )
        fixed_excess = _ceil_scale(
            sum(fixed.udnyttet_n - ceiling * fixed.harmoni_area_ha for fixed in input.fixed_fields)
        )
        model.Add(chosen_excess + fixed_excess <= 0).with_name(
            f"højst {number(ceiling)} kg udnyttet N pr. ha harmoniareal i gennemsnit"
        )

    if constraints.min_fen is not None:
        model.Add(total_fen >= _scale(constraints.min_fen)).with_name(
            f"mindst {number(constraints.min_fen)} foderenheder i gennemsnit"
        )

    if constraints.max_fen is not None:
        model.Add(total_fen <= _scale(constraints.max_fen)).with_name(
            f"højst {number(constraints.max_fen)} foderenheder i gennemsnit"
        )

    min_ton, max_ton = constraints.min_husdyrgodning_ton, constraints.max_husdyrgodning_ton
    if min_ton is not None or max_ton is not None:
        total_ton = sum(
            _scale(option.husdyrgodning_ton) * choice_vars[(field.id, option.key)]
            for field in input.fields
            for option in field.options
        ) + sum(_scale(fixed.husdyrgodning_ton) for fixed in input.fixed_fields)
        if min_ton is not None:
            model.Add(total_ton >= _scale(min_ton)).with_name(
                f"mindst {number(min_ton)} ton gylle i gennemsnit"
            )
        if max_ton is not None:
            model.Add(total_ton <= _scale(max_ton)).with_name(
                f"højst {number(max_ton)} ton gylle i gennemsnit"
            )

    model.Maximize(total_db2)
    if hint:
        set_rotation_hint(model, choice_vars, hint)
    if require_solution:
        logger.info(
            "optimizer_model_built mode=standard crop_limits=%d duration_seconds=%.3f",
            len(constraints.crop_area_limits),
            time.monotonic() - started,
        )

    active_gap = RELATIVE_GAP_LIMIT
    if use_rotation_trials(rotation_groups, require_solution):
        solver, status, bound, active_gap = search_rotation_trials(
            model,
            input,
            choice_vars,
            rotation_groups,
            input.time_limit_seconds,
            RELATIVE_GAP_LIMIT,
            SCALE,
            on_progress,
        )
    else:
        solver, status = search(
            model,
            input.time_limit_seconds,
            RELATIVE_GAP_LIMIT,
            require_solution=require_solution,
            objective_units_per_dkk_year=SCALE,
            on_progress=on_progress,
        )
        bound = solver.best_objective_bound

    if status == cp_model.OPTIMAL:
        output_status = "OPTIMAL"
    elif status == cp_model.FEASIBLE:
        output_status = "FEASIBLE"
    elif status == cp_model.INFEASIBLE:
        return OptimizationOutput(
            status="INFEASIBLE",
            assignments=(),
            total_db2=0,
            total_n_load_kg=0,
            total_leaching_kg=0,
            total_fen=0,
        )
    else:
        return OptimizationOutput(
            status="UNKNOWN",
            assignments=(),
            total_db2=0,
            total_n_load_kg=0,
            total_leaching_kg=0,
            total_fen=0,
        )

    assignments = []
    total_db2_value = sum(fixed.db2 for fixed in input.fixed_fields)
    total_n_load_value = sum(fixed.n_load for fixed in input.fixed_fields)
    total_leaching_value = sum(fixed.leaching for fixed in input.fixed_fields)
    total_fen_value = sum(fixed.fen for fixed in input.fixed_fields)
    for field in input.fields:
        for option in field.options:
            if solver.BooleanValue(choice_vars[(field.id, option.key)]):
                assignments.append(
                    AssignedRotation(
                        field_id=field.id,
                        rotation_id=option.id,
                        years=option.years,
                        db2=option.db2,
                        n_load=option.n_load,
                        leaching=option.leaching,
                        fen=option.fen,
                    )
                )
                total_db2_value += option.db2
                total_n_load_value += option.n_load
                total_leaching_value += option.leaching
                total_fen_value += option.fen
                break

    return OptimizationOutput(
        status=output_status,
        assignments=tuple(assignments),
        total_db2=total_db2_value,
        total_n_load_kg=total_n_load_value,
        total_leaching_kg=total_leaching_value,
        total_fen=total_fen_value,
        optimality_gap_pct=objective_gap_pct(bound, solver.objective_value),
        gap_limit_pct=active_gap * 100,
    )
