import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

os.environ.setdefault("DATABASE_URL", "postgresql+psycopg://dst2:dst2@localhost:5432/dst2")

from app.data import repository
from app.data.simulation_store import project_fields
from app.domain.optimization import NUM_YEARS
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationYear,
)
from app.domain.simulation import CreateSimulationRequest
from app.services.scenario.rotations import compute_yearly_summary

PERMANENT_GRASS = 252


def _permanent_candidate() -> RotationCandidateEvaluation:
    return RotationCandidateEvaluation(
        ref=RotationCandidateRef(
            saedskiftevariant="permanent", variant=str(PERMANENT_GRASS), n_norm_pct="100"
        ),
        active_len=NUM_YEARS,
        years=[
            RotationCandidateYearResult(
                year=RotationYear(afgrode_kode=PERMANENT_GRASS, afgrode_navn="Græs"),
                leaching_kg_n_ha=10,
                leaching_detail={},
                db_kr_ha=2000,
                db_detail={"udbytte": 3200, "udbytteenhed": "FE/ha"},
            )
            for _ in range(NUM_YEARS)
        ],
        avg_leaching_kg_n_ha=10,
        avg_db_kr_ha=2000,
        avg_fen=3200,
    )


def _stored_setup(session) -> dict:
    """The fields and order create_simulation writes onto the simulation row."""
    [values] = [
        call.args[0].compile().params
        for call in session.execute.call_args_list
        if call.args[0].__visit_name__ == "update" and call.args[0].table.name == "simulation"
    ]
    return values


class PermanentFieldLockTests(unittest.TestCase):
    def test_locked_permanent_field_stores_its_projection_not_its_history(self) -> None:
        # The farm field still carries its "Aktuel" figures from 2024-2026.
        farm_field = {
            "id": "farm-field",
            "farm_id": "farm",
            "imk_id": 1,
            "name": "55-0",
            "area_ha": 4,
            "retention": 25,
            "kvotegivende": True,
            "db2": 1,
            "n_load": 99,
            "leaching": 132,
            "fen": 5000,
        }
        registry_row = SimpleNamespace(
            jbnr=4,
            crop_history={"2026": PERMANENT_GRASS},
            secondary_crop_history={},
            goedningsregion=None,
            oeko=False,
        )
        with (
            patch.object(repository, "SessionLocal"),
            patch.object(repository, "_farm_exists", return_value=True),
            patch.object(
                repository, "_registry_contexts_for_imk_ids", return_value={1: registry_row}
            ),
            patch.object(repository, "_soil_data_for_context", return_value=None),
            patch.object(repository, "real_history_lookback", return_value={}),
            patch.object(repository, "is_permanent_afgrode", return_value=True),
            patch.object(
                repository,
                "generate_permanent_crop_candidate",
                return_value=_permanent_candidate(),
            ),
        ):
            from app.domain.field import FieldRecord

            setup_field, _ = repository.prepare_simulation_field(
                FieldRecord.model_validate(farm_field),
                registry_row,
                CreateSimulationRequest(name="Locked"),
            )
            setup = {"fields": {"farm-field": setup_field}, "field_order": ["farm-field"]}

        # Read back the way the field list and Optimér see a locked mark.
        [field] = project_fields(setup["fields"], setup["field_order"], None)
        self.assertEqual(field.allowed_rotation_ids, [f"permanent:{PERMANENT_GRASS}:100"])
        self.assertEqual(field.db2, 2000 * 4)
        self.assertEqual(field.leaching, 10 * 4)
        self.assertEqual(field.n_load, 10 * 4 * 0.75)
        self.assertEqual(field.fen, 3200 * 4)

    def test_a_context_saved_before_catch_crops_prepares_without_them(self) -> None:
        saved_before_catch_crops = repository.saved_registry_context(
            {
                "jbnr": 4,
                "goedningsregion": None,
                "oeko": False,
                "kvotegivende": True,
                "crop_history": {"2026": 1},
                "percolation_by_kategori": None,
                "org_n_topsoil": None,
                "s_soil": None,
            }
        )
        years = _permanent_candidate().years
        with (
            patch.object(repository, "_soil_data_for_context", return_value=None),
            patch.object(repository, "real_history_lookback", return_value={}) as lookback,
            patch.object(repository, "is_permanent_afgrode", return_value=False),
            patch.object(
                repository, "evaluate_real_history_for_field", return_value=years
            ) as history,
        ):
            from app.domain.field import FieldRecord

            setup, _ = repository.prepare_simulation_field(
                FieldRecord(
                    id="field",
                    farm_id="farm",
                    name="55-0",
                    area_ha=4,
                    db2=0,
                    n_load=0,
                    leaching=0,
                    crop_rotation=[year.year for year in years],
                ),
                saved_before_catch_crops,
                CreateSimulationRequest(name="Saved before catch crops"),
            )

        lookback.assert_called_once_with({"2026": 1}, 4, None, False, None)
        self.assertIsNone(history.call_args.kwargs["secondary_crop_history"])
        self.assertIn("baseline_candidate", setup)

    def test_a_field_saved_with_eight_history_years_is_calculated_on_the_last_three(self) -> None:
        saved = [RotationYear(afgrode_kode=code, afgrode_navn=str(code)) for code in range(1, 9)]
        years = [
            RotationCandidateYearResult(
                year=RotationYear(afgrode_kode=code, afgrode_navn=str(code)),
                leaching_kg_n_ha=leaching,
                leaching_detail={},
                db_kr_ha=1000,
                db_detail={"udbytte": 100, "udbytteenhed": "FE/ha"},
            )
            for code, leaching in ((6, 30), (7, 60), (8, 90))
        ]
        registry_row = SimpleNamespace(
            jbnr=4,
            crop_history={"2019": 99, "2026": 99},
            secondary_crop_history={},
            goedningsregion=None,
            oeko=False,
        )
        with (
            patch.object(repository, "_soil_data_for_context", return_value=None),
            patch.object(repository, "real_history_lookback", return_value={}),
            patch.object(repository, "is_permanent_afgrode", return_value=False),
            patch.object(
                repository, "evaluate_real_history_for_field", return_value=years
            ) as history,
        ):
            from app.domain.field import FieldRecord

            setup, _ = repository.prepare_simulation_field(
                FieldRecord(
                    id="field",
                    farm_id="farm",
                    name="55-0",
                    area_ha=2,
                    retention=50,
                    db2=0,
                    n_load=0,
                    leaching=0,
                    crop_rotation=saved,
                ),
                registry_row,
                CreateSimulationRequest(name="Saved with eight years"),
            )

        crop_history = history.call_args.args[0]
        self.assertEqual(
            [crop_history[str(year)] for year in (2019, 2024, 2025, 2026)], [99, 6, 7, 8]
        )
        baseline = setup["baseline"]
        self.assertEqual([year["afgrode_kode"] for year in baseline["crop_rotation"]], [6, 7, 8])
        self.assertEqual(
            (baseline["leaching"], baseline["n_load"], baseline["db2"], baseline["fen"]),
            (60 * 2, 60 * 2 * 0.5, 1000 * 2, 100 * 2),
        )


class YearlySummaryTests(unittest.TestCase):
    def test_udledning_counts_only_kvotegivende_marker(self) -> None:
        candidate = _permanent_candidate()
        fields = [
            SimpleNamespace(
                id=field_id,
                rotation_id=candidate.ref.to_id(),
                beregningsareal_ha=area,
                retention=None,
                kvotegivende=kvotegivende,
            )
            for field_id, area, kvotegivende in (("quota", 2, True), ("no-quota", 3, False))
        ]
        selected = (fields, {field.id: candidate for field in fields})
        with patch.object(repository, "selected_evaluations", return_value=selected):
            summary = compute_yearly_summary("farm", "simulation", "member@example.com")

        self.assertEqual(len(summary), NUM_YEARS)
        for entry in summary:
            self.assertEqual(entry.total_n_load_kg, 10 * 2)
            self.assertEqual(entry.total_db2, 2000 * (2 + 3))
            self.assertEqual(entry.total_fen, 3200 * (2 + 3))
            self.assertEqual(entry.field_count, 2)

    def test_a_mark_counts_with_its_area_without_the_fradragsareal(self) -> None:
        from app.domain.field import FieldRecord

        candidate = _permanent_candidate()
        mark = FieldRecord(
            id="mark",
            farm_id="farm",
            name="55-0",
            rotation_id=candidate.ref.to_id(),
            area_ha=4,
            fradragsareal_ha=0.5,
            retention=25,
            kvotegivende=True,
            db2=0,
            n_load=0,
            leaching=0,
        )
        selected = ([mark], {"mark": candidate})
        with patch.object(repository, "selected_evaluations", return_value=selected):
            [first, *_] = compute_yearly_summary("farm", "simulation", "member@example.com")

        self.assertEqual(first.total_n_load_kg, 7.5 * 3.5)
        self.assertEqual(first.total_db2, 2000 * 3.5)
        self.assertEqual(first.total_fen, 3200 * 3.5)


if __name__ == "__main__":
    unittest.main()
