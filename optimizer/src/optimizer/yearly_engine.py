"""CP-SAT model for "Års-optimering" (Phase 11), parallel to engine.py's solve().

It operates on per-calendar-year udledning/DB2 instead of scenarie totals. See
YearlyRotationOption and related types in optimization/models.py for why this is
a peer system rather than a rewrite of solve().
"""

import logging
import math
import time
from collections import defaultdict
from collections.abc import Mapping

from ortools.sat.python import cp_model

from app.domain.optimization import START_CALENDAR_YEAR
from optimizer.crop_area import add_crop_area_limits, add_udlaeg_area_limits
from optimizer.deadline import OptimizationDeadlineError, solver_time_limit
from optimizer.feed_allocation import fractional_feed_hint
from optimizer.infeasibility import catchment_label, number
from optimizer.models import (
    RELATIVE_GAP_LIMIT,
    SCALE,
    AssignedRotation,
    YearlyOptimizationInput,
    YearlyOptimizationOutput,
)
from optimizer.models import (
    scale as _scale,
)
from optimizer.rotation_limit import add_rotation_limit
from optimizer.rotation_trials import search_rotation_trials, use_rotation_trials
from optimizer.search import (
    OptimizationUnknownError,
    ProgressReporter,
    SearchBounds,
    objective_gap_pct,
    search,
    set_rotation_hint,
)
from optimizer.stop import OptimizationStopped, check_stop

logger = logging.getLogger(__name__)
# A cap variable's domain when its opland has no cap in a solve. Far above any
# udledning a farm can reach, even scaled by SCALE.
_NO_CAP = 10**15

Caps = Mapping[int | None, tuple[float | None, ...]]


def _ceil_scale(value: float) -> int:
    """Scale up, so that rounding can never let a ceiling be exceeded."""
    return math.ceil(round(value * SCALE, 6))


def _highest_kvotegivende_n_load_by_year(
    input: YearlyOptimizationInput, kystvand_id: int
) -> list[float]:
    """The most udledning an opland's kvotegivende marker can have in each year."""
    highest = [0.0] * input.planning_years
    for field in input.fields:
        if field.kvotegivende and field.kystvand_id == kystvand_id:
            for y in range(input.planning_years):
                highest[y] += max(option.n_load_by_year[y] for option in field.options)
    for fixed in input.fixed_fields:
        if fixed.kvotegivende and fixed.kystvand_id == kystvand_id:
            for y in range(input.planning_years):
                highest[y] += fixed.n_load_by_year[y]
    return highest


def _trade_bounds_by_year(
    input: YearlyOptimizationInput, kystvand_id: int, kvote: float
) -> list[tuple[int, int]]:
    """Whole-kg bounds on one opland's trade in each year.

    Selling stops where the kvote reaches 0. Buying stops where the kvote
    covers the opland's highest possible udledning that year, as more can only
    cost; one extra kg absorbs the rounding of the scaled terms.
    """
    highest = _highest_kvotegivende_n_load_by_year(input, kystvand_id)
    return [
        (-math.floor(kvote), max(0, math.ceil(load - kvote)) + 1) for load in highest
    ]


def _infeasible_output(
    status: str, planning_years: int, db2_upper_bound: float | None = None
) -> YearlyOptimizationOutput:
    return YearlyOptimizationOutput(
        status=status,
        assignments=(),
        total_db2=0,
        total_n_load_kg=0,
        total_leaching_kg=0,
        total_fen=0,
        total_db2_by_year=(0.0,) * planning_years,
        total_n_load_by_year=(0.0,) * planning_years,
        db2_upper_bound=db2_upper_bound,
    )


def _feed_allocation(input: YearlyOptimizationInput, seconds: float) -> dict[str, str] | None:
    started = time.monotonic()
    allocation = fractional_feed_hint(input, started + min(5, seconds * 0.1))
    logger.info(
        "yearly_feed_allocation hint_found=%s duration_seconds=%.3f",
        allocation is not None,
        time.monotonic() - started,
    )
    return allocation


def solve_yearly(
    input: YearlyOptimizationInput,
    hint: Mapping[str, str] | None = None,
    *,
    model: cp_model.CpModel | None = None,
    require_solution: bool = False,
    on_progress: ProgressReporter | None = None,
) -> YearlyOptimizationOutput:
    """Solve "Års-optimering".

    hint maps a field id to the option key to start the search from, typically a
    neighbouring solution of a closely related model. It only guides CP-SAT; a
    hint that is infeasible for this model is repaired or ignored by the solver.
    """
    seconds = input.time_limit_seconds
    deadline = None
    allocation = None
    if require_solution and input.constraints.min_fen and input.fields:
        started = time.monotonic()
        budget = solver_time_limit(seconds)
        deadline = started + budget
        if not hint:
            allocation = _feed_allocation(input, budget)
    started = time.monotonic()
    yearly = YearlyModel(input, model=model)
    if require_solution:
        logger.info(
            "optimizer_model_built mode=yearly crop_limits=%d duration_seconds=%.3f",
            len(input.constraints.crop_area_limits),
            time.monotonic() - started,
        )
    if deadline is not None:
        seconds = max(0, deadline - time.monotonic())
    return yearly.solve(
        input.constraints.max_n_load_by_kystvandopland_and_year,
        seconds,
        hint,
        input.relative_gap_limit,
        require_solution=require_solution,
        feed_hint=allocation,
        on_progress=on_progress,
    )


class YearlyModel:
    """The "Års-optimering" CP-SAT model, built once and solved for several caps.

    Building the model is the slow part for large scenarier (tens of thousands
    of shifted options), so callers that only vary the udledning caps, like the
    kvote value curve, build it once. Every opland and year with a cap in the
    input gets a cap variable whose domain is fixed to the cap of each solve; a
    solve may change those caps or lift them (None), but not add new ones. An
    opland with kvotehandel has no cap variables: its kvote and trade bound it.
    """

    def __init__(self, input: YearlyOptimizationInput, *, model: cp_model.CpModel | None = None):
        self.input = input
        if model is None:
            model = cp_model.CpModel()
        self.model = model
        self.choice_vars: dict[tuple[str, str], cp_model.IntVar] = {}
        self.cap_vars: dict[tuple[int | None, int], cp_model.IntVar] = {}
        choice_vars = self.choice_vars

        for field in input.fields:
            check_stop()
            field_choice_vars = []
            for option in field.options:
                variable = model.NewBoolVar(f"field_{field.id}_option_{option.key}")
                choice_vars[(field.id, option.key)] = variable
                field_choice_vars.append(variable)
            model.Add(sum(field_choice_vars) == 1)

        years = range(input.planning_years)
        db2_terms_by_year: list[list] = [[] for _ in years]
        n_load_terms_by_kystvand_year: dict[int | None, list[list]] = defaultdict(
            lambda: [[] for _ in years]
        )
        kvotegivende_n_load_terms_by_kystvand_year: dict[int | None, list[list]] = defaultdict(
            lambda: [[] for _ in years]
        )
        fen_terms_by_year: list[list] = [[] for _ in years]
        for field in input.fields:
            check_stop()
            year_terms = n_load_terms_by_kystvand_year[field.kystvand_id]
            kvotegivende_year_terms = (
                kvotegivende_n_load_terms_by_kystvand_year[field.kystvand_id]
                if field.kvotegivende
                else None
            )
            for option in field.options:
                variable = choice_vars[(field.id, option.key)]
                for y in years:
                    db2_terms_by_year[y].append(_scale(option.db2_by_year[y]) * variable)
                    n_load_term = _scale(option.n_load_by_year[y]) * variable
                    year_terms[y].append(n_load_term)
                    if kvotegivende_year_terms is not None:
                        kvotegivende_year_terms[y].append(n_load_term)
                    fen_terms_by_year[y].append(_scale(option.fen_by_year[y]) * variable)

        # Locked marks are not decision variables - there is nothing to choose -
        # but their already-decided per-year contribution still counts toward
        # the per-year kystvandopland cap, the db2_swing_pct stability check, the
        # per-year FEN bounds and the DB2 total, so it is added as a plain
        # constant per year alongside the CP-SAT terms above.
        for fixed in input.fixed_fields:
            year_terms = n_load_terms_by_kystvand_year[fixed.kystvand_id]
            kvotegivende_year_terms = (
                kvotegivende_n_load_terms_by_kystvand_year[fixed.kystvand_id]
                if fixed.kvotegivende
                else None
            )
            for y in years:
                db2_terms_by_year[y].append(_scale(fixed.db2_by_year[y]))
                n_load_term = _scale(fixed.n_load_by_year[y])
                year_terms[y].append(n_load_term)
                if kvotegivende_year_terms is not None:
                    kvotegivende_year_terms[y].append(n_load_term)
                fen_terms_by_year[y].append(_scale(fixed.fen_by_year[y]))

        self.total_db2_by_year = total_db2_by_year = [sum(terms) for terms in db2_terms_by_year]
        total_fen_by_year = [sum(terms) for terms in fen_terms_by_year]
        total_n_load_by_kystvand_year = {
            kystvand_id: [sum(terms) for terms in year_terms]
            for kystvand_id, year_terms in n_load_terms_by_kystvand_year.items()
        }
        self.kvotegivende_n_load_by_kystvand_year = kvotegivende_n_load_by_kystvand_year = {
            kystvand_id: [sum(terms) for terms in year_terms]
            for kystvand_id, year_terms in kvotegivende_n_load_terms_by_kystvand_year.items()
        }
        self.kvotegivende_oplande = set(kvotegivende_n_load_by_kystvand_year)
        self.total_n_load_by_year = [
            sum(
                total_n_load_by_kystvand_year[kystvand_id][y]
                for kystvand_id in total_n_load_by_kystvand_year
            )
            for y in years
        ]
        total_db2 = sum(total_db2_by_year)

        constraints = input.constraints

        add_crop_area_limits(model, input, choice_vars)
        self.rotation_groups = add_rotation_limit(model, input, choice_vars)
        add_udlaeg_area_limits(model, input, choice_vars)

        kvote_by_kystvand = constraints.kvote_by_kystvandopland
        self.trades = trades = {trade.kystvand_id: trade for trade in constraints.quota_trades}
        for trade in trades.values():
            if (
                trade.kystvand_id not in kvotegivende_n_load_by_kystvand_year
                or trade.kystvand_id not in kvote_by_kystvand
            ):
                raise ValueError(
                    f"Kvotehandel needs kvotegivende marker in kystvandopland {trade.kystvand_id}"
                )

        for kystvand_id, caps in constraints.max_n_load_by_kystvandopland_and_year.items():
            year_totals = kvotegivende_n_load_by_kystvand_year.get(kystvand_id)
            if year_totals is None or kystvand_id in trades:
                continue
            for y in years:
                if caps[y] is not None:
                    cap = model.NewIntVar(-_NO_CAP, _NO_CAP, f"cap_{kystvand_id}_{y}")
                    self.cap_vars[(kystvand_id, y)] = cap
                    model.Add(year_totals[y] <= cap).with_name(
                        f"udledning på højst {number(caps[y])} kg N "
                        f"for {catchment_label(kystvand_id)} i {START_CALENDAR_YEAR + y}"
                    )

        # A bought and a sold amount per year; a trade that is the same each year
        # shares one pair. Buying and selling the same kg never improves DB2.
        quota_payments = []
        for kystvand_id, trade in trades.items():
            year_totals = kvotegivende_n_load_by_kystvand_year[kystvand_id]
            kvote = kvote_by_kystvand[kystvand_id]
            bounds = _trade_bounds_by_year(input, kystvand_id, kvote)
            if trade.same_each_year:
                bounds = [(max(lower for lower, _ in bounds), max(upper for _, upper in bounds))]
            trade_vars = [
                (
                    model.NewIntVar(0, upper, f"quota_bought_{kystvand_id}_{y}"),
                    model.NewIntVar(0, -lower, f"quota_sold_{kystvand_id}_{y}"),
                )
                for y, (lower, upper) in enumerate(bounds)
            ]
            if trade.same_each_year:
                trade_vars *= input.planning_years
            quota_payments.extend(
                _scale(trade.buy_price_kr_per_kg) * bought
                - _scale(trade.sell_price_kr_per_kg) * sold
                for bought, sold in trade_vars
            )
            for y, (bought, sold) in enumerate(trade_vars):
                model.Add(year_totals[y] <= _scale(kvote) + SCALE * (bought - sold)).with_name(
                    f"udledningskvoten på {number(kvote)} kg N med kvotehandel "
                    f"for {catchment_label(kystvand_id)} i {START_CALENDAR_YEAR + y}"
                )

        # In every calendar year the farm's total utilised N stays within the
        # ceiling times its total harmoniareal that year, as engine.py's solve()
        # does for the period; a mark may exceed it if the others stay below.
        ceiling = constraints.max_udnyttet_n_per_harmoni_ha
        if ceiling is not None:
            for y in years:
                chosen_excess = sum(
                    _ceil_scale(
                        option.udnyttet_n_by_year[y] - ceiling * option.harmoni_area_by_year[y]
                    )
                    * choice_vars[(field.id, option.key)]
                    for field in input.fields
                    for option in field.options
                )
                fixed_excess = _ceil_scale(
                    sum(
                        fixed.udnyttet_n_by_year[y] - ceiling * fixed.harmoni_area_by_year[y]
                        for fixed in input.fixed_fields
                    )
                )
                model.Add(chosen_excess + fixed_excess <= 0).with_name(
                    f"højst {number(ceiling)} kg udnyttet N pr. ha harmoniareal "
                    f"i {START_CALENDAR_YEAR + y}"
                )

        if constraints.db2_swing_pct is not None:
            pct = constraints.db2_swing_pct
            upper = round(100 + pct)
            lower = round(max(0, 100 - pct))
            for y in years:
                annual = total_db2_by_year[y] * input.planning_years * 100
                model.Add(annual <= total_db2 * upper).with_name(
                    f"højst {number(pct)} % udsving i DB2 i {START_CALENDAR_YEAR + y}"
                )
                model.Add(annual >= total_db2 * lower).with_name(
                    f"højst {number(pct)} % udsving i DB2 i {START_CALENDAR_YEAR + y}"
                )

        # Unlike the scenarie-average bound in engine.py's solve(), min_fen/max_fen
        # hold in every calendar year: a herd needs its foderenheder each year, so a
        # surplus in one year cannot make up for a shortfall in another.
        for y in years:
            if constraints.min_fen is not None:
                model.Add(total_fen_by_year[y] >= _scale(constraints.min_fen)).with_name(
                    f"mindst {number(constraints.min_fen)} foderenheder i {START_CALENDAR_YEAR + y}"
                )
            if constraints.max_fen is not None:
                model.Add(total_fen_by_year[y] <= _scale(constraints.max_fen)).with_name(
                    f"højst {number(constraints.max_fen)} foderenheder i {START_CALENDAR_YEAR + y}"
                )

        # The farm's husdyrgødning is bound by what its animals produce and what
        # it can take in each year, so the tonnes hold in every calendar year too.
        min_ton, max_ton = constraints.min_husdyrgodning_ton, constraints.max_husdyrgodning_ton
        if min_ton is not None or max_ton is not None:
            for y in range(input.planning_years):
                chosen_ton = sum(
                    _scale(option.husdyrgodning_ton_by_year[y])
                    * choice_vars[(field.id, option.key)]
                    for field in input.fields
                    for option in field.options
                )
                total_ton = chosen_ton + sum(
                    _scale(fixed.husdyrgodning_ton_by_year[y]) for fixed in input.fixed_fields
                )
                if min_ton is not None:
                    model.Add(total_ton >= _scale(min_ton)).with_name(
                        f"mindst {number(min_ton)} ton gylle i {START_CALENDAR_YEAR + y}"
                    )
                if max_ton is not None:
                    model.Add(total_ton <= _scale(max_ton)).with_name(
                        f"højst {number(max_ton)} ton gylle i {START_CALENDAR_YEAR + y}"
                    )

        # total_db2 adds up all planning years, and each year's trade is paid in
        # that year. The swing limit above stays on the crops' DB2, also when the
        # trade varies by year: the limit is about the crops' income varying.
        self.net_db2 = total_db2 - sum(quota_payments)
        model.Maximize(self.net_db2)

    def copy(self) -> "YearlyModel":
        """An independent copy, for solving in another thread at the same time.

        Every solve changes the model's caps and hint in place, so concurrent
        solves need a model each. Cloning the CP-SAT model is much cheaper than
        building it again from the options. The clone keeps every variable's
        index, so the yearly sums read after a solve, which are evaluated by
        index, are shared; the variables a solve changes are the clone's own.
        """
        clone = object.__new__(YearlyModel)
        clone.__dict__.update(self.__dict__)
        clone.model = self.model.clone()
        clone.choice_vars = {
            key: clone.model.get_bool_var_from_proto_index(variable.Index())
            for key, variable in self.choice_vars.items()
        }
        clone.cap_vars = {
            key: clone.model.get_int_var_from_proto_index(variable.Index())
            for key, variable in self.cap_vars.items()
        }
        return clone

    def _set_caps(self, caps: Caps) -> None:
        for (kystvand_id, y), variable in self.cap_vars.items():
            year_caps = caps.get(kystvand_id)
            cap = year_caps[y] if year_caps is not None else None
            low, high = (-_NO_CAP, _NO_CAP) if cap is None else (_scale(cap), _scale(cap))
            domain = self.model.Proto().variables[variable.Index()].domain
            domain.clear()
            domain.extend([low, high])
        # An opland without kvotegivende marker has no cap constraint at all, and
        # a traded opland is bounded by its kvote, so their caps are ignored, as
        # when the model is built.
        for kystvand_id, year_caps in caps.items():
            if kystvand_id not in self.kvotegivende_oplande or kystvand_id in self.trades:
                continue
            for y, cap in enumerate(year_caps):
                if cap is not None and (kystvand_id, y) not in self.cap_vars:
                    raise ValueError(
                        f"Opland {kystvand_id} year {y} had no cap when the model was built"
                    )

    def _verify_feed_hint(
        self, hint: Mapping[str, str], deadline: float
    ) -> tuple[cp_model.CpSolver | None, cp_model.CpSolverStatus]:
        """Find one whole-field assignment under every rule, without optimizing DB2 yet."""
        if not set_rotation_hint(self.model, self.choice_vars, hint):
            return None, cp_model.UNKNOWN
        self.model.clear_objective()
        try:
            seconds = deadline - time.monotonic()
            if seconds <= 0:
                return None, cp_model.UNKNOWN
            solver, status = search(self.model, seconds, 0, require_solution=False)
            return (solver if status in (cp_model.OPTIMAL, cp_model.FEASIBLE) else None), status
        finally:
            self.model.maximize(self.net_db2)
            self.model.clear_hints()

    def solve(
        self,
        caps: Caps,
        time_limit_seconds: float,
        hint: Mapping[str, str] | None = None,
        relative_gap_limit: float = RELATIVE_GAP_LIMIT,
        *,
        require_solution: bool = False,
        feed_hint: Mapping[str, str] | None = None,
        on_progress: ProgressReporter | None = None,
    ) -> YearlyOptimizationOutput:
        input = self.input
        years = input.planning_years
        self._set_caps(caps)
        verified = None
        if feed_hint or (hint and require_solution and input.constraints.min_fen and input.fields):
            started = time.monotonic()
            deadline = started + min(20, time_limit_seconds * 0.2)
            status = cp_model.UNKNOWN
            if hint:
                # Try the previous rotations under today's rules. Reserve most of
                # the startup budget for the feed allocation if they no longer fit.
                verified, status = self._verify_feed_hint(
                    hint, started + min(5, time_limit_seconds * 0.05)
                )
                if verified is None and feed_hint is None:
                    # The allocation also diagnoses a provable feed shortfall.
                    feed_hint = _feed_allocation(input, time_limit_seconds)
            if verified is None and status != cp_model.INFEASIBLE and feed_hint:
                verified, status = self._verify_feed_hint(feed_hint, deadline)
            elapsed = time.monotonic() - started
            logger.info(
                "yearly_feed_start verified=%s duration_seconds=%.3f", verified is not None, elapsed
            )
            if status == cp_model.INFEASIBLE:
                return _infeasible_output("INFEASIBLE", years)
            time_limit_seconds = max(0, time_limit_seconds - elapsed)
        verified_bounds = None
        if verified is None:
            set_rotation_hint(self.model, self.choice_vars, hint)
        else:
            # Include trade amounts and caps: this is a complete feasible hint.
            verified_bounds = SearchBounds(-math.inf, SCALE * years, on_progress)
            verified_bounds.update(math.inf, verified.value(self.net_db2))
            self.model.clear_hints()
            values = verified.response_proto.solution
            self.model.proto.solution_hint.vars.extend(range(len(values)))
            self.model.proto.solution_hint.values.extend(values)
        active_gap = relative_gap_limit
        try:
            if use_rotation_trials(self.rotation_groups, require_solution):
                solver, status, bound, active_gap = search_rotation_trials(
                    self.model,
                    input,
                    self.choice_vars,
                    self.rotation_groups,
                    time_limit_seconds,
                    relative_gap_limit,
                    SCALE * years,
                    on_progress,
                    verified_plan=(verified, verified.value(self.net_db2)) if verified else None,
                )
            else:
                solver, status = search(
                    self.model,
                    time_limit_seconds,
                    relative_gap_limit,
                    require_solution=require_solution,
                    objective_units_per_dkk_year=SCALE * years,
                    on_progress=on_progress,
                    bounds=verified_bounds,
                )
                bound = solver.best_objective_bound
        except (OptimizationUnknownError, OptimizationDeadlineError, OptimizationStopped):
            if verified is None:
                raise
            solver, status = verified, cp_model.FEASIBLE
            bound = verified_bounds.bound
        if verified is not None and (
            status == cp_model.UNKNOWN
            or (
                status in (cp_model.OPTIMAL, cp_model.FEASIBLE)
                and verified.value(self.net_db2) > solver.value(self.net_db2)
            )
        ):
            if status == cp_model.UNKNOWN:
                bound = math.nan
            solver, status = verified, cp_model.FEASIBLE
        # The objective sums the scaled DB2 of every year, less any quota
        # payments; total_db2 is the unscaled yearly average.
        db2_upper_bound = bound / (SCALE * years) if math.isfinite(bound) else None

        if status == cp_model.OPTIMAL:
            output_status = "OPTIMAL"
        elif status == cp_model.FEASIBLE:
            output_status = "FEASIBLE"
        elif status == cp_model.INFEASIBLE:
            return _infeasible_output("INFEASIBLE", years)
        else:
            return _infeasible_output("UNKNOWN", years, db2_upper_bound)

        assignments = []
        # Same averaging convention as the solved fields below: db2_by_year/
        # n_load_by_year/leaching_by_year hold one real calendar-year value each.
        total_db2_value = sum(sum(fixed.db2_by_year) / years for fixed in input.fixed_fields)
        total_n_load_value = sum(
            sum(fixed.n_load_by_year) / years for fixed in input.fixed_fields
        )
        total_leaching_value = sum(
            sum(fixed.leaching_by_year) / years for fixed in input.fixed_fields
        )
        total_fen_value = sum(fixed.fen for fixed in input.fixed_fields)
        for field in input.fields:
            for option in field.options:
                if solver.BooleanValue(self.choice_vars[(field.id, option.key)]):
                    # Field figures represent an average year, not a period total.
                    db2_value = sum(option.db2_by_year) / years
                    n_load_value = sum(option.n_load_by_year) / years
                    leaching_value = sum(option.leaching_by_year) / years
                    assignments.append(
                        AssignedRotation(
                            field_id=field.id,
                            rotation_id=option.id,
                            years=option.years,
                            db2=db2_value,
                            n_load=n_load_value,
                            leaching=leaching_value,
                            fen=option.fen,
                        )
                    )
                    total_db2_value += db2_value
                    total_n_load_value += n_load_value
                    total_leaching_value += leaching_value
                    total_fen_value += option.fen
                    break

        scaled_db2_by_year = tuple(solver.value(total) for total in self.total_db2_by_year)
        saved_net_db2 = sum(scaled_db2_by_year)
        total_n_load_by_year_value = tuple(
            solver.Value(total) / SCALE for total in self.total_n_load_by_year
        )

        quota_trades = {}
        for kystvand_id, trade in self.trades.items():
            kvote = input.constraints.kvote_by_kystvandopland[kystvand_id]
            year_totals = self.kvotegivende_n_load_by_kystvand_year[kystvand_id]
            # Within the gap limit the solver may keep a few kg of trade the plan
            # does not use, or buy and sell the same kg at equal prices. The
            # smallest net trade that still covers the chosen plan never pays
            # more, so report that one: bought when it is positive, sold when not.
            needed = tuple(
                max(
                    -math.floor(kvote),
                    -((_scale(kvote) - solver.Value(year_totals[y])) // SCALE),
                )
                for y in range(years)
            )
            quota_trades[kystvand_id] = (
                (max(needed),) * years if trade.same_each_year else needed
            )
            saved_net_db2 -= sum(
                kg * _scale(trade.buy_price_kr_per_kg if kg >= 0 else trade.sell_price_kr_per_kg)
                for kg in quota_trades[kystvand_id]
            )

        return YearlyOptimizationOutput(
            status=output_status,
            assignments=tuple(assignments),
            total_db2=total_db2_value,
            total_n_load_kg=total_n_load_value,
            total_leaching_kg=total_leaching_value,
            total_fen=total_fen_value,
            total_db2_by_year=tuple(db2 / SCALE for db2 in scaled_db2_by_year),
            total_n_load_by_year=total_n_load_by_year_value,
            quota_trades=quota_trades,
            db2_upper_bound=db2_upper_bound,
            optimality_gap_pct=objective_gap_pct(bound, saved_net_db2),
            gap_limit_pct=active_gap * 100,
        )
