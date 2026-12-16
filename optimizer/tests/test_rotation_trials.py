import math
import os
import unittest
from threading import Event
from types import SimpleNamespace
from unittest.mock import patch

from ortools.sat.python import cp_model

from app.domain.optimization import NUM_YEARS
from app.domain.rotation_candidate import RotationYear
from optimizer import rotation_trials
from optimizer.engine import solve
from optimizer.models import (
    ConstraintsInput,
    FieldInput,
    OptimizationInput,
    RotationOption,
    YearlyConstraintsInput,
    YearlyFieldInput,
    YearlyOptimizationInput,
    YearlyRotationOption,
)
from optimizer.rotation_limit import RotationGroup
from optimizer.search import search
from optimizer.stop import OptimizationStopped


def _result(score, choices):
    return SimpleNamespace(objective_value=score, response_proto=SimpleNamespace(solution=choices))


class RotationStabilityTests(unittest.TestCase):
    def test_only_a_change_in_the_incumbents_used_rotations_restarts_the_clock(self):
        groups = {"A": RotationGroup(3, (0, 1)), "B": RotationGroup(4, (2,))}
        stability = rotation_trials.RotationStability(groups)
        self.assertIsNone(stability.changed_at)
        with patch.object(rotation_trials.time, "monotonic", return_value=100) as clock:
            stability.observe(_result(10, [1, 0, 0, 1, 1]))  # B enabled but unused
            clock.return_value = 250
            stability.observe(_result(12, [0, 1, 0, 1, 0]))  # another variant of A
            stability.observe(_result(11, [0, 0, 1, 0, 1]))  # worse than the incumbent
            self.assertEqual(stability.changed_at, 100)
            stability.observe(_result(13, [0, 0, 1, 0, 1]))
            self.assertEqual(stability.changed_at, 250)
            self.assertEqual(stability.rotations, {"B"})

    def test_watchdog_switches_at_four_minutes_without_another_solution_callback(self):
        self.assertEqual(rotation_trials.STABLE_SECONDS, 240)
        stability = rotation_trials.RotationStability({"A": RotationGroup(1, (0,))})
        stopped = Event()
        with patch.object(rotation_trials.time, "monotonic", return_value=100) as clock:
            stability.observe(_result(10, [1, 1]))
            clock.return_value = 340
            with stability.watch(SimpleNamespace(stop_search=stopped.set)):
                self.assertTrue(stopped.wait(1))
            self.assertTrue(stability.triggered)


def _option(rotation, db2, fen=0, crops=(1, 2), *, n_load=0):
    key = f"{rotation}:1:100"
    return RotationOption(
        key,
        key,
        tuple(RotationYear(afgrode_kode=c, afgrode_navn=str(c)) for c in crops),
        db2=db2,
        n_load=n_load,
        leaching=0,
        fen=fen,
    )


class ChallengerRankingTests(unittest.TestCase):
    def pick(self, farm, outsiders, *, limit=1, excluded=()):
        # Replay an incumbent that chose the first option on each field.
        model = cp_model.CpModel()
        choices = {}
        values = []
        for field in farm.fields:
            for index, option in enumerate(field.options):
                choices[field.id, option.key] = model.new_bool_var(option.key)
                values.append(int(index == 0))
        return rotation_trials._challengers(
            farm, choices, values, outsiders, set(excluded), limit, math.inf
        )

    def test_equal_weights_without_a_quota_and_no_combining_incompatible_variants(self):
        options = (
            _option("kept", 0, n_load=100),
            _option("split:profit", 100_000, n_load=100),
            _option("split:low-n", 0, n_load=0),
            _option("balanced", 80_000, n_load=30),
        )
        field = FieldInput("west", 1, None, options, kvotegivende=False)
        farm = OptimizationInput((field,), ConstraintsInput({}, None, None), 900)
        # The balanced option scores (80% + 70%)/2; either split variant scores 50%.
        self.assertEqual(self.pick(farm, {"split", "balanced"}), ["balanced"])

    def test_only_a_feed_minimum_adds_an_equal_weight_for_increased_feed(self):
        options = (
            _option("kept", 0, fen=1000, n_load=100),
            _option("cash", 100_000, fen=1000, n_load=0),
            _option("more-feed", 60_000, fen=2000, n_load=40),
            _option("less-feed", 75_000, fen=0, n_load=25),
        )
        field = FieldInput("west", 1, None, options)
        for minimum, maximum, expected in (
            (None, None, "cash"),
            (None, 2000, "cash"),
            (500, None, "more-feed"),
            (500, 2000, "more-feed"),
            (0, None, "more-feed"),
        ):
            with self.subTest(minimum=minimum, maximum=maximum):
                farm = OptimizationInput((field,), ConstraintsInput({}, minimum, maximum), 900)
                self.assertEqual(self.pick(farm, {"cash", "more-feed", "less-feed"}), [expected])

    def test_second_pick_improves_a_different_field_instead_of_duplicating_the_first(self):
        west = FieldInput(
            "west", 1, None, (_option("kept", 0), _option("A", 100), _option("B", 99))
        )
        east = FieldInput("east", 1, None, (_option("kept", 0), _option("C", 20)))
        farm = OptimizationInput((west, east), ConstraintsInput({}, None, None), 900)
        self.assertEqual(self.pick(farm, {"A", "B", "C"}, limit=2), ["A", "C"])

    def test_credit_already_available_options_but_ignore_previously_excluded_rotations(self):
        west_options = (_option("kept", 0), _option("single", 100, crops=(1,)), _option("A", 99))
        west = FieldInput("west", 1, None, west_options)
        east = FieldInput(
            "east", 1, None, (_option("kept", 0), _option("excluded", 1000), _option("B", 5))
        )
        farm = OptimizationInput((west, east), ConstraintsInput({}, None, None), 900)
        self.assertEqual(self.pick(farm, {"A", "B"}, excluded={"excluded"}), ["B"])

    def test_yearly_ranking_uses_total_crop_db2_and_the_best_annual_n_and_feed_gains(self):
        def yearly(key, db2, load_in_first_year, feed_in_last_year):
            return YearlyRotationOption(
                key=key,
                id=key,
                candidate=None,
                years=_option(key, 0).years,
                db2_by_year=(db2,) * NUM_YEARS,
                n_load_by_year=(load_in_first_year,) + (100,) * (NUM_YEARS - 1),
                leaching_by_year=(0,) * NUM_YEARS,
                fen=0,
                fen_by_year=(100,) * (NUM_YEARS - 1) + (feed_in_last_year,),
            )

        kept = yearly("kept", 0, 100, 100)
        balanced = yearly("balanced", 80, 30, 180)
        self.assertEqual(
            rotation_trials._advantages(kept, balanced, include_feed=True),
            (80 * NUM_YEARS, 70, 80),
        )
        field = YearlyFieldInput(
            "west", 1, None, (kept, balanced, yearly("cash", 100, 100, 100))
        )
        farm = YearlyOptimizationInput((field,), YearlyConstraintsInput({}, None, 100, None), 900)
        self.assertEqual(self.pick(farm, {"cash", "balanced"}), ["balanced"])


class RotationTrialSearchTests(unittest.TestCase):
    def run_stalled_search(self, *, finish_at=3, stop_at=None, bound_on_stop=None, timeout=False):
        # C is profitable but loses needed feed. D supplies it, but switching
        # only to D loses money. The solver must be able to pick both together.
        extra_options = (_option("E", 18), _option("F", 17), _option("G", 16), _option("AA", 15))
        fields = (
            FieldInput("west", 1, None, (_option("A", 5, 10), _option("C", 20), *extra_options)),
            FieldInput("east", 1, None, (_option("B", 10), _option("D", 8, 10))),
            FieldInput("grass", 1, None, (_option("AA", 1, crops=(3,)), _option("C", 0))),
        )
        farm = OptimizationInput(
            fields, ConstraintsInput({}, 10, None, max_distinct_rotations=2), 900
        )
        original = cp_model.CpModel()
        pools = []
        progress = []
        stopped = Event()

        def replay(model, seconds, gap, **kwargs):
            if kwargs.get("fix_hint"):
                return search(model, seconds, gap, **kwargs)
            pools.append(
                {
                    v.name.removeprefix("rotation_")
                    for v in model.proto.variables
                    if v.name.startswith("rotation_") and v.domain[1]
                }
            )
            stage = len(pools)
            self.assertEqual(model is original, stage == 1)
            self.assertEqual(seconds, 900 - (stage - 1) * 240)
            self.assertEqual(gap, (0.003, 0.002, 0.001)[stage - 1])
            if stage == stop_at:
                # The new stage has the carried plan but no inherited bound.
                self.assertEqual(kwargs["bounds"].bound, math.inf)
                if bound_on_stop is not None:
                    kwargs["bounds"].update(bound_on_stop)
                if timeout:
                    clock.monotonic.return_value = 900
                    return search(model, 0, gap, **kwargs)
                raise OptimizationStopped
            if stage == finish_at:
                return search(model, seconds, gap, **kwargs)
            # Replay a stalled solve. Stage 1 retains the old plan and stage 2
            # actually optimizes its shortlist before the second switch.
            seeded, status = search(model, seconds, 0, require_solution=False, fix_hint=stage == 1)
            self.assertEqual(status, cp_model.OPTIMAL)
            found = SimpleNamespace(
                objective_value=seeded.objective_value,
                best_objective_bound=40_000 if stage == 1 else 30_000,
                response_proto=seeded.response_proto,
                BooleanValue=seeded.BooleanValue,
            )
            kwargs["on_improvement"](found)
            kwargs["bounds"].update(found.best_objective_bound, found.objective_value)
            self.assertTrue(stopped.wait(1))
            stopped.clear()
            clock.monotonic.return_value += 240
            return found, cp_model.FEASIBLE

        hint = {f.id: f.options[0].key for f in fields}
        with (
            patch.dict(os.environ, {"OPTIMIZER_ROTATION_TRIALS": "1"}),
            patch.object(rotation_trials, "time") as clock,
            patch.object(rotation_trials, "STABLE_SECONDS", 0),
            patch.object(cp_model.CpSolver, "stop_search", side_effect=stopped.set),
            patch.object(rotation_trials, "search", side_effect=replay),
        ):
            clock.monotonic.return_value = 0
            result = solve(
                farm, model=original, require_solution=True, hint=hint, on_progress=progress.append
            )
        return result, pools, progress

    def test_two_nested_shortlists_follow_the_new_incumbent_and_report_local_gap(self):
        result, pools, progress = self.run_stalled_search()
        self.assertEqual(
            pools,
            [
                {"A", "B", "C", "D", "E", "F", "G", "AA"},
                {"A", "B", "C", "D", "E", "F", "G"},
                {"C", "D", "B", "A"},
            ],
        )
        # The excluded AA group's single-crop sequence is still available.
        self.assertEqual(
            {a.rotation_id.split(":")[0] for a in result.assignments}, {"C", "D", "AA"}
        )
        self.assertEqual(result.status, "OPTIMAL")
        self.assertEqual(result.total_db2, 29)
        self.assertEqual(result.gap_limit_pct, 0.1)
        self.assertEqual(result.optimality_gap_pct, 0)
        self.assertEqual([p.net_db2_dkk_per_year for p in progress[:3]], [16, 16, 29])
        self.assertIsNone(progress[0].optimality_gap_pct)
        self.assertEqual(progress[1].optimality_gap_pct, 150)
        self.assertAlmostEqual(progress[2].optimality_gap_pct, 100 * (30 - 29) / 29)
        self.assertEqual(progress[-1].net_db2_dkk_per_year, 29)
        self.assertEqual(progress[-1].optimality_gap_pct, 0)

    def test_stages_can_finish_without_further_narrowing(self):
        for stage, target in [(1, 0.3), (2, 0.2)]:
            with self.subTest(stage=stage):
                result, pools, _ = self.run_stalled_search(finish_at=stage)
                self.assertEqual(len(pools), stage)
                self.assertEqual(result.status, "OPTIMAL")
                self.assertEqual(result.gap_limit_pct, target)
                self.assertEqual(result.optimality_gap_pct, 0)

    def test_early_stop_uses_only_the_current_stages_bound_with_the_carried_plan(self):
        for stage, db2, limit in [(2, 16, 0.2), (3, 29, 0.1)]:
            previous_gap = 150 if stage == 2 else 100 * (30 - 29) / 29
            for bound in (None, db2 * 4000, db2 * 1000 + 10):
                with self.subTest(stage=stage, bound=bound):
                    result, pools, progress = self.run_stalled_search(
                        stop_at=stage, bound_on_stop=bound
                    )
                    self.assertEqual(len(pools), stage)
                    self.assertEqual(result.status, "FEASIBLE")
                    self.assertEqual(result.total_db2, db2)
                    self.assertEqual(result.gap_limit_pct, limit)
                    if bound is None:
                        self.assertIsNone(result.optimality_gap_pct)
                        self.assertAlmostEqual(progress[-1].optimality_gap_pct, previous_gap)
                    else:
                        stage_gap = 100 * (bound - db2 * 1000) / (db2 * 1000)
                        self.assertAlmostEqual(result.optimality_gap_pct, stage_gap)
                        self.assertAlmostEqual(
                            progress[-1].optimality_gap_pct, min(previous_gap, stage_gap)
                        )

    def test_deadline_before_first_shortlist_solution_returns_the_incumbent_without_an_old_gap(
        self,
    ):
        result, pools, _ = self.run_stalled_search(stop_at=2, timeout=True)
        self.assertEqual(len(pools), 2)
        self.assertEqual(result.status, "FEASIBLE")
        self.assertEqual(result.total_db2, 16)
        self.assertEqual(result.gap_limit_pct, 0.2)
        self.assertIsNone(result.optimality_gap_pct)

    def test_uncapped_analysis_and_opted_out_searches_skip_trials(self):
        with patch.dict(os.environ, {"OPTIMIZER_ROTATION_TRIALS": "1"}):
            self.assertFalse(rotation_trials.use_rotation_trials({}, True))
            self.assertFalse(rotation_trials.use_rotation_trials({"A": 1}, False))
        with patch.dict(os.environ, {"OPTIMIZER_ROTATION_TRIALS": "0"}):
            self.assertFalse(rotation_trials.use_rotation_trials({"A": 1}, True))
