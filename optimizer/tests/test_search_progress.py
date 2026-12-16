import math
import unittest
from unittest.mock import patch

from ortools.sat.python import cp_model

from app.domain.optimization import OptimizationProgress
from optimizer import search


class SearchProgressTests(unittest.TestCase):
    def setUp(self):
        self.reported = []
        self.progress = search._SearchProgress(
            units_per_dkk_year=1000,
            bounds=search.SearchBounds(-math.inf, 1000, self.reported.append),
        )

    def solution(self, seconds, objective, bound=2200):
        with patch.multiple(
            cp_model.CpSolverSolutionCallback,
            wall_time=seconds,
            objective_value=objective,
            best_objective_bound=bound,
        ):
            self.progress.on_solution_callback()

    def test_improvement_before_ten_minutes_is_silent(self):
        with self.assertNoLogs(search.logger, level="INFO"):
            self.solution(599.99, 1000)

    def test_reports_first_solution_then_first_known_gap_then_a_better_plan(self):
        self.solution(0.1, -1000, bound=math.inf)
        self.solution(0.2, -1000)
        self.solution(0.3, -1200)
        self.solution(0.4, 2000, bound=2200)
        self.assertEqual(
            self.reported,
            [
                OptimizationProgress(net_db2_dkk_per_year=-1),
                OptimizationProgress(net_db2_dkk_per_year=-1, optimality_gap_pct=320),
                OptimizationProgress(net_db2_dkk_per_year=2, optimality_gap_pct=10),
            ],
        )

    def test_first_solution_time_is_retained_across_improvements(self):
        self.assertIsNone(self.progress.first_solution_seconds)
        self.solution(0.1, 1000)
        self.solution(0.5, 2000)
        self.assertEqual(self.progress.first_solution_seconds, 0.1)

    def test_logs_each_improvement_from_ten_minutes_onward(self):
        self.solution(590, 500)

        with self.assertLogs(search.logger, level="INFO") as logs:
            self.solution(600, 1000)
            self.solution(610, 2000)

        self.assertEqual(
            [record.getMessage() for record in logs.records],
            [
                "elapsed_seconds=600.0 net_db2_dkk_per_year=1.0 optimality_gap_pct=120.00",
                "elapsed_seconds=610.0 net_db2_dkk_per_year=2.0 optimality_gap_pct=10.00",
            ],
        )

    def test_equal_or_worse_solutions_after_ten_minutes_are_silent(self):
        self.solution(590, 2000)

        with self.assertNoLogs(search.logger, level="INFO"):
            self.solution(600, 2000)
            self.solution(610, 1000)

    def test_late_first_solution_logs_without_a_finite_bound(self):
        with self.assertLogs(search.logger, level="INFO") as logs:
            self.solution(620, -1000, bound=math.inf)

        self.assertEqual(
            logs.records[0].getMessage(), "elapsed_seconds=620.0 net_db2_dkk_per_year=-1.0"
        )

    def test_quota_search_is_silent(self):
        model = cp_model.CpModel()
        model.maximize(model.new_bool_var("choose"))

        with patch.object(search, "PROGRESS_AFTER_SECONDS", 0), self.assertNoLogs(search.logger):
            search.search(
                model, 5, 0.003, require_solution=False, objective_units_per_dkk_year=1000
            )

    def test_bound_callbacks_publish_only_visible_gap_decreases_at_unchanged_db2(self):
        bounds = search.SearchBounds(-math.inf, 1000, self.reported.append)

        def solve(solver, model, callback):
            solver.best_bound_callback(100238)
            self.assertFalse(self.reported)  # No assignment yet.
            with patch.multiple(
                cp_model.CpSolverSolutionCallback,
                wall_time=0.1,
                objective_value=100000,
                best_objective_bound=100238,
            ):
                callback.on_solution_callback()
            solver.best_bound_callback(100231)  # Still displays as 0.24%.
            self.assertEqual(len(self.reported), 1)
            for bound in (100230, 100225, 100075, 100070):
                solver.best_bound_callback(bound)
            self.assertEqual(
                [p.optimality_gap_pct for p in self.reported], [0.238, 0.23, 0.075, 0.07]
            )
            with patch.multiple(
                cp_model.CpSolverSolutionCallback,
                wall_time=0.2,
                objective_value=100001,  # Better plan, still displays as 0.07%.
                best_objective_bound=100070,
            ):
                callback.on_solution_callback()
            return cp_model.FEASIBLE

        with patch.multiple(
            cp_model.CpSolver,
            solve=solve,
            wall_time=1,
            objective_value=100001,
            best_objective_bound=100067,
        ):
            search.search(
                cp_model.CpModel(),
                5,
                0.003,
                require_solution=True,
                objective_units_per_dkk_year=1000,
                bounds=bounds,
            )
        self.assertEqual([p.net_db2_dkk_per_year for p in self.reported], [100] * 4 + [100.001])
        self.assertEqual(self.reported[-1].optimality_gap_pct, 100 * 69 / 100001)
        self.assertEqual(bounds.bound, 100067)
