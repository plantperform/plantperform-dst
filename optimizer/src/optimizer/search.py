"""CP-SAT search settings shared by the average and yearly models."""

import logging
import math
import os
from collections.abc import Callable, Mapping
from threading import Lock

from ortools.sat.python import cp_model

from app.domain.optimization import NO_SOLUTION_WITHIN_TIME_LIMIT, OptimizationProgress
from optimizer.deadline import SOLVER_TIME_LIMIT_SECONDS, solver_time_limit
from optimizer.stop import check_stop, interruptible_search

logger = logging.getLogger(__name__)
PROGRESS_AFTER_SECONDS = 10 * 60
ProgressReporter = Callable[[OptimizationProgress], None]


class SearchBounds:
    """Best feasible score and upper bound in one search space, in solver units."""

    def __init__(self, score: float, units: int, on_progress: ProgressReporter | None):
        self.score = score
        self.bound = math.inf
        self.units = units
        self.on_progress = on_progress
        self.last_displayed_gap = math.inf
        self.lock = Lock()

    def start_stage(self, score: float):
        # A shortlist keeps the last live report, but calculates its own bound.
        with self.lock:
            self.score = score
            self.bound = math.inf

    def update(self, bound: float, score: float = -math.inf):
        with self.lock:
            better_plan = score > self.score
            if not better_plan and bound >= self.bound:
                return
            self.bound = min(self.bound, bound)
            self.score = max(self.score, score)
            if self.on_progress is None or not math.isfinite(self.score):
                return
            progress = OptimizationProgress(
                net_db2_dkk_per_year=self.score / self.units,
                optimality_gap_pct=objective_gap_pct(self.bound, self.score),
            )
            displayed = progress.displayed_gap_pct
            if better_plan or (displayed is not None and displayed < self.last_displayed_gap):
                self.on_progress(progress)
                self.last_displayed_gap = math.inf if displayed is None else displayed


class _SearchProgress(cp_model.CpSolverSolutionCallback):
    def __init__(
        self,
        units_per_dkk_year: int,
        bounds: SearchBounds | None = None,
        on_improvement: Callable[[cp_model.CpSolverSolutionCallback], None] | None = None,
    ):
        super().__init__()
        self.units_per_dkk_year = units_per_dkk_year
        self.bounds = bounds
        self.on_improvement = on_improvement
        self.best = -math.inf
        self.first_solution_seconds: float | None = None

    def on_solution_callback(self):
        if self.first_solution_seconds is None:
            self.first_solution_seconds = self.wall_time
        objective = self.objective_value
        if self.bounds is not None:
            self.bounds.update(self.best_objective_bound, objective)
        if objective <= self.best:
            return
        self.best = objective
        if self.on_improvement is not None:
            self.on_improvement(self)
        elapsed = self.wall_time
        net_db2 = objective / self.units_per_dkk_year
        gap = optimality_gap_pct(self)
        if elapsed >= PROGRESS_AFTER_SECONDS:
            logger.info(
                "elapsed_seconds=%.1f net_db2_dkk_per_year=%s%s",
                elapsed,
                net_db2,
                f" optimality_gap_pct={gap:.2f}" if gap is not None else "",
            )


class OptimizationUnknownError(Exception):
    code = NO_SOLUTION_WITHIN_TIME_LIMIT


def set_rotation_hint(
    model: cp_model.CpModel,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
    hint: Mapping[str, str] | None,
) -> bool:
    """Suggest one current option per matched field; leave unmatched fields free."""
    model.clear_hints()
    if not hint:
        return False
    matched = {field_id: key for field_id, key in hint.items() if (field_id, key) in choice_vars}
    if matched:
        for (field_id, key), variable in choice_vars.items():
            if field_id in matched:
                model.add_hint(variable, key == matched[field_id])
    return bool(matched)


def search(
    model: cp_model.CpModel,
    seconds: float,
    relative_gap: float,
    *,
    require_solution: bool,
    objective_units_per_dkk_year: int | None = None,
    on_progress: ProgressReporter | None = None,
    presolve: bool = False,
    fix_hint: bool = False,
    solver: cp_model.CpSolver | None = None,
    on_improvement: Callable[[cp_model.CpSolverSolutionCallback], None] | None = None,
    bounds: SearchBounds | None = None,
) -> tuple[cp_model.CpSolver, cp_model.CpSolverStatus]:
    if solver is None:
        solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = int(os.getenv("OPTIMIZER_SOLVER_THREADS", "2"))
    # Presolve spends most of its time comparing near-identical rotation options.
    solver.parameters.cp_model_presolve = presolve
    solver.parameters.fix_variables_to_their_hinted_value = fix_hint
    solver.parameters.relative_gap_limit = relative_gap
    # A simulation job must publish a plan or a reason. Quota analysis manages
    # its own per-point budgets and can use an UNKNOWN point's objective bound.
    progress = None
    if require_solution:
        seconds = solver_time_limit(seconds)
        if objective_units_per_dkk_year is not None:
            if bounds is None and on_progress is not None:
                bounds = SearchBounds(-math.inf, objective_units_per_dkk_year, on_progress)
            progress = _SearchProgress(objective_units_per_dkk_year, bounds, on_improvement)
    if bounds is not None:
        solver.best_bound_callback = bounds.update
    solver.parameters.max_time_in_seconds = seconds
    with interruptible_search(solver):
        status = solver.solve(model, progress)
        if bounds is not None and status in (cp_model.OPTIMAL, cp_model.FEASIBLE):
            bounds.update(solver.best_objective_bound, solver.objective_value)
    if status == cp_model.UNKNOWN:
        check_stop()
    if progress is not None:
        first = progress.first_solution_seconds
        logger.info(
            "optimizer_search status=%s first_solution_seconds=%s duration_seconds=%.3f",
            solver.status_name(status),
            "none" if first is None else f"{first:.3f}",
            solver.wall_time,
        )
    if status == cp_model.MODEL_INVALID:
        raise RuntimeError(f"Invalid optimization model: {solver.solution_info()}")
    if status == cp_model.UNKNOWN and require_solution:
        duration = "1 time" if seconds == SOLVER_TIME_LIMIT_SECONDS else "den tilgængelige søgetid"
        raise OptimizationUnknownError(
            f"Optimeringen fandt ingen løsning, der opfylder reglerne, inden for {duration}."
        )
    return solver, status


def optimality_gap_pct(
    solver: cp_model.CpSolver | cp_model.CpSolverSolutionCallback,
) -> float | None:
    """CP-SAT's relative gap in percent, using its original scaled objective."""
    return objective_gap_pct(solver.best_objective_bound, solver.objective_value)


def objective_gap_pct(bound: float, objective: float) -> float | None:
    if not (math.isfinite(bound) and math.isfinite(objective)):
        return None
    return 100 * abs(bound - objective) / max(1, abs(objective))
