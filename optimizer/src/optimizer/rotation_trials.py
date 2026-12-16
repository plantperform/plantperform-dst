"""Narrow a stable rotation search twice, using each stage's own objective bound."""

import logging
import math
import os
import time
from contextlib import contextmanager, nullcontext
from threading import Condition, Thread

from ortools.sat.python import cp_model

from optimizer.deadline import OptimizationDeadlineError, solver_time_limit
from optimizer.models import OptimizationInput, YearlyOptimizationInput, YearlyRotationOption
from optimizer.rotation_limit import RotationGroup, counted_rotation
from optimizer.search import (
    OptimizationUnknownError,
    ProgressReporter,
    SearchBounds,
    objective_gap_pct,
    search,
)
from optimizer.stop import OptimizationStopped, check_stop

logger = logging.getLogger(__name__)
STABLE_SECONDS = 4 * 60
SHORTLIST_STAGES = ((5, 0.002), (2, 0.001))
FEASIBLE = (cp_model.OPTIMAL, cp_model.FEASIBLE)


def use_rotation_trials(groups: dict[str, RotationGroup], require_solution: bool) -> bool:
    return bool(groups and require_solution and os.getenv("OPTIMIZER_ROTATION_TRIALS", "1") != "0")


def _used(groups, solution):
    # A flag may be enabled without being used. Inspect the selected field
    # options, ignoring fixed rotations and exempt single-crop sequences.
    return frozenset(r for r, group in groups.items() if any(solution[i] for i in group.choices))


class RotationStability:
    """Interrupt even a completely silent CP-SAT search once its incumbent set is stable."""

    def __init__(self, groups: dict[str, RotationGroup]):
        self.groups = groups
        self.best = -math.inf
        self.rotations = None
        self.changed_at = None
        self.triggered = False
        self.closed = False
        self.condition = Condition()

    def observe(self, source, score=None):
        if score is None:
            score = source.objective_value
        with self.condition:
            if score <= self.best:
                return
            self.best = score
            rotations = _used(self.groups, source.response_proto.solution)
            if rotations != self.rotations:
                self.rotations = rotations
                self.changed_at = time.monotonic()
                self.condition.notify()

    @contextmanager
    def watch(self, solver):
        def wait_for_stable_set():
            with self.condition:
                while not self.closed:
                    if self.changed_at is None:
                        self.condition.wait()
                        continue
                    remaining = self.changed_at + STABLE_SECONDS - time.monotonic()
                    if remaining <= 0:
                        self.triggered = True
                        break
                    self.condition.wait(remaining)
                else:
                    return
            solver.stop_search()

        thread = Thread(target=wait_for_stable_set, name="rotation-stability", daemon=True)
        thread.start()
        try:
            yield
        finally:
            with self.condition:
                self.closed = True
                self.condition.notify()
            thread.join()


def _advantages(current, other, include_feed):
    """Positive whole-field gains of one actual option over the incumbent."""
    if isinstance(other, YearlyRotationOption):
        profit = sum(other.db2_by_year) - sum(current.db2_by_year)
        load = max(
            before - after
            for before, after in zip(current.n_load_by_year, other.n_load_by_year, strict=True)
        )
        if include_feed:
            feed = max(
                after - before
                for before, after in zip(current.fen_by_year, other.fen_by_year, strict=True)
            )
    else:
        profit = other.db2 - current.db2
        load = current.n_load - other.n_load
        if include_feed:
            feed = other.fen - current.fen
    gains = (max(0.0, profit), max(0.0, load))
    return (*gains, max(0.0, feed)) if include_feed else gains


def _check_ranking_budget(deadline):
    check_stop()
    if time.monotonic() >= deadline:
        raise OptimizationDeadlineError("Optimeringen overskred den samlede tidsgrænse.")


def _challengers(input, choice_vars, solution, outsiders, excluded, limit, deadline):
    include_feed = input.constraints.min_fen is not None

    def field_options():
        # Two passes keep memory proportional to fields and groups, not all variants.
        for field in input.fields:
            _check_ranking_budget(deadline)
            current = next(o for o in field.options if solution[choice_vars[field.id, o.key].index])
            options = []
            for option in field.options:
                rotation = counted_rotation(option.id, (y.afgrode_kode for y in option.years))
                if rotation not in excluded:
                    options.append((rotation, _advantages(current, option, include_feed)))
            yield field.id, options

    # A full-scale gain on an axis is the sum of the best available gain on
    # each field. All active axes get equal weight regardless of their units.
    scales = [0.0] * (3 if include_feed else 2)
    for _, options in field_options():
        for i in range(len(scales)):
            scales[i] += max(gains[i] for _, gains in options)
    weights = [1 / (len(scales) * scale) if scale > 0 else 0.0 for scale in scales]

    scores = {rotation: {} for rotation in sorted(outsiders)}
    covered = {}
    for field_id, options in field_options():
        covered[field_id] = 0.0
        for rotation, gains in options:
            score = sum(gain * weight for gain, weight in zip(gains, weights, strict=True))
            if rotation in scores:
                by_field = scores[rotation]
                if score > by_field.get(field_id, 0.0):
                    by_field[field_id] = score
            else:
                # Incumbent groups, locked groups and exempt sequences are already available.
                covered[field_id] = max(covered[field_id], score)

    standalone = {rotation: sum(by_field.values()) for rotation, by_field in scores.items()}

    def priority(rotation):
        extra = sum(
            max(0.0, score - covered[field_id]) for field_id, score in scores[rotation].items()
        )
        return extra, standalone[rotation]

    selected = []
    for _ in range(limit):
        _check_ranking_budget(deadline)
        winner = max(scores, key=priority)
        selected.append(winner)
        for field_id, score in scores.pop(winner).items():
            covered[field_id] = max(covered[field_id], score)
    return selected


def _shortlist(model, input, choice_vars, groups, allowed, values, limit, deadline):
    used = _used(groups, values)
    outsiders = allowed - used
    if len(outsiders) > limit:
        challengers = _challengers(
            input, choice_vars, values, outsiders, groups.keys() - allowed, limit, deadline
        )
    else:
        challengers = sorted(outsiders)
    allowed = used.union(challengers)
    shortlist = model.clone()
    shortlist.clear_hints()
    hint = shortlist.proto.solution_hint
    hint.vars.extend(range(len(values)))
    hint.values.extend(values)
    for rotation in groups.keys() - allowed:
        flag = groups[rotation].flag
        shortlist.proto.variables[flag].domain[1] = 0
        # An unused rotation's flag can still be set in the original assignment.
        hint.values[flag] = 0

    return shortlist, allowed


def _run_stage(model, deadline, target, progress, stability, incumbent, presolve):
    solver = cp_model.CpSolver()
    if stability and incumbent is not None:
        stability.observe(incumbent, progress.score)

    with stability.watch(solver) if stability else nullcontext():
        try:
            solver, status = search(
                model,
                max(0, deadline - time.monotonic()),
                target,
                require_solution=True,
                presolve=presolve,
                solver=solver,
                objective_units_per_dkk_year=progress.units,
                on_improvement=stability.observe if stability else None,
                bounds=progress,
            )
        except OptimizationUnknownError:
            if incumbent is None:
                raise
            status = cp_model.UNKNOWN
    return solver, status


def search_rotation_trials(
    model: cp_model.CpModel,
    input: OptimizationInput | YearlyOptimizationInput,
    choice_vars: dict[tuple[str, str], cp_model.IntVar],
    groups: dict[str, RotationGroup],
    seconds: float,
    gap: float,
    units: int,
    on_progress: ProgressReporter | None,
    *,
    verified_plan: tuple[cp_model.CpSolver, float] | None = None,
) -> tuple[cp_model.CpSolver, cp_model.CpSolverStatus, float, float]:
    """Return the best plan, status, upper bound and target of the last active stage."""
    deadline = time.monotonic() + solver_time_limit(seconds)
    best, best_score = verified_plan or (None, -math.inf)
    progress = SearchBounds(best_score, units, on_progress)
    active_gap = gap
    stages = ((None, gap), *SHORTLIST_STAGES)
    allowed = frozenset(groups)
    try:
        if best is None and model.proto.solution_hint.vars:
            # Keep a prior plan only after checking today's constraints and prices.
            solver, status = search(
                model,
                min(5, max(0, deadline - time.monotonic()) * 0.05),
                0,
                require_solution=False,
                fix_hint=True,
                presolve=True,
            )
            if status in FEASIBLE:
                best, best_score = solver, solver.objective_value
                progress.update(math.inf, best_score)

        for stage, (limit, target) in enumerate(stages, start=1):
            stage_model = model
            if limit is not None:
                check_stop()
                if time.monotonic() >= deadline:
                    break
                stage_model, allowed = _shortlist(
                    model,
                    input,
                    choice_vars,
                    groups,
                    allowed,
                    best.response_proto.solution,
                    limit,
                    deadline,
                )
                check_stop()
                if time.monotonic() >= deadline:
                    break
                logger.info("rotation_trials_started stage=%d allowed=%s", stage, sorted(allowed))
                progress.start_stage(best_score)
            active_gap = min(gap, target)
            stability = RotationStability(groups) if stage < len(stages) else None
            solver, status = _run_stage(
                stage_model, deadline, active_gap, progress, stability, best, limit is not None
            )
            if status in FEASIBLE and solver.objective_value > best_score:
                best, best_score = solver, solver.objective_value
            if best is None:
                return solver, status, progress.bound, active_gap
            pct = objective_gap_pct(progress.bound, best_score)
            if status == cp_model.OPTIMAL or (pct is not None and pct <= active_gap * 100):
                return best, cp_model.OPTIMAL, progress.bound, active_gap
            if stability is None or not stability.triggered:
                break
    except (OptimizationStopped, OptimizationDeadlineError, OptimizationUnknownError):
        if best is None:
            raise
    return best, cp_model.FEASIBLE, progress.bound, active_gap
