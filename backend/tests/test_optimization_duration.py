"""Public settings must not control the worker's execution budget."""

import unittest
from uuid import uuid4

from app.domain.optimization import (
    OptimizationSettings,
    OptimizeSimulationRequest,
    OptimizeSimulationResponse,
    YearlyOptimizeSimulationRequest,
)
from app.domain.simulation import CreateSimulationRequest, Simulation, UpdateSimulationRequest
from app.services.read_models import calendar_summary


class PlanningYearsTests(unittest.TestCase):
    def test_creation_defaults_to_four_and_old_snapshots_keep_eight(self):
        created = CreateSimulationRequest(name="New")
        self.assertEqual(created.optimization_settings.planning_years, 4)
        saved = dict(id="sim", farm_id="farm", name="Saved", created_at="2026-10-14")
        self.assertEqual(Simulation(**saved).optimization_settings.planning_years, 8)
        for kind in ("optimize", "yearly"):
            for flag, years in [
                ({}, 8),
                ({"longSimulation": True}, 8),
                ({"longSimulation": False}, 4),
            ]:
                simulation = Simulation(**saved, optimization_settings={"kind": kind, **flag})
                snapshot = Simulation.model_validate(simulation.model_dump(mode="json"))
                self.assertEqual(snapshot.optimization_settings.planning_years, years)
                self.assertEqual(
                    snapshot.model_dump(by_alias=True)["optimizationSettings"]["longSimulation"],
                    years == 8,
                )

    def test_old_result_has_eight_years_even_without_annual_totals(self):
        result = OptimizeSimulationResponse(
            status="OPTIMAL",
            objective_db2=100,
            total_n_load_kg=10,
            total_leaching_kg=20,
            total_fen=0,
            fields=[],
            assignments=[],
        )
        self.assertEqual(
            result.model_dump(mode="json", by_alias=True)["calendarYears"], list(range(2027, 2035))
        )

    def test_manual_figures_supply_the_calendar_before_the_first_run(self):
        entries = calendar_summary({"yearly_summary": [{"year": i} for i in range(1, 5)]})
        self.assertEqual([entry["year"] for entry in entries], [2027, 2028, 2029, 2030])

    def test_summary_uses_saved_calendar_even_for_sparse_figures(self):
        data = {
            "saved_result": {"response": {"calendar_years": [2035, 2036, 2037]}},
            "yearly_summary": [{"year": 2, "total_db2": 42}],
        }
        self.assertEqual(calendar_summary(data), [{"year": 2036, "total_db2": 42}])


class ServerDurationTests(unittest.TestCase):
    def test_legacy_durations_are_ignored_by_both_request_models(self):
        for model in (OptimizeSimulationRequest, YearlyOptimizeSimulationRequest):
            for name in ("timeLimitSeconds", "time_limit_seconds"):
                for value in (1, 90, 7200, -1, "invalid"):
                    with self.subTest(model=model.__name__, name=name, value=value):
                        request = model.model_validate(
                            {"expectedRevision": 0, "runId": str(uuid4()), name: value}
                        )
                        self.assertNotIn(name, request.model_dump(by_alias=True))
                        self.assertNotIn("time_limit_seconds", request.model_fields)

    def test_create_edit_and_existing_simulations_ignore_saved_durations(self):
        legacy = {
            "kind": "yearly",
            "timeLimitSeconds": 1,
            "time_limit_seconds": 7200,
            "db2SwingPct": 20,
            "excludedAfgrodekoder": [11],
        }
        models = [
            OptimizationSettings.model_validate(legacy),
            CreateSimulationRequest(name="New", optimization_settings=legacy).optimization_settings,
            UpdateSimulationRequest(
                expected_revision=0, optimization_settings=legacy
            ).optimization_settings,
            Simulation(
                id="sim",
                farm_id="farm",
                name="Saved",
                created_at="2026-10-14",
                optimization_settings=legacy,
            ).optimization_settings,
        ]
        for settings in models:
            data = settings.model_dump(by_alias=True)
            self.assertNotIn("timeLimitSeconds", data)
            self.assertNotIn("time_limit_seconds", data)
            self.assertEqual(settings.kind, "yearly")
            self.assertEqual(settings.db2_swing_pct, 20)
            self.assertEqual(settings.excluded_afgrodekoder, [11])
