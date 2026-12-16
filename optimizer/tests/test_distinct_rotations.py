import unittest
from unittest.mock import patch

from app.domain.field import FieldRecord
from app.domain.optimization import NUM_YEARS, OptimizationInfeasibleError
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationYear,
    SimulationFieldCandidates,
)
from app.domain.simulation import OptimizationConstraints, Simulation
from optimizer import orchestrator
from optimizer.preparation import PreparedSnapshot


def candidate(reference, crops, db2=0):
    return RotationCandidateEvaluation(
        ref=RotationCandidateRef.from_id(reference),
        active_len=NUM_YEARS,
        years=[
            RotationCandidateYearResult(
                year=RotationYear(
                    afgrode_kode=crops[i % len(crops)],
                    afgrode_navn="Test",
                    udlaeg_kode=968 if i % 2 else None,
                ),
                leaching_kg_n_ha=0,
                leaching_detail={},
                db_kr_ha=db2,
                db_detail={},
            )
            for i in range(NUM_YEARS)
        ],
        avg_leaching_kg_n_ha=0,
        avg_db_kr_ha=db2,
        avg_fen=0,
    )


def run(yearly, limit, choices, locked=()):
    simulation = Simulation(
        id="sim",
        farm_id="farm",
        name="Test",
        created_at="now",
        rotation_groups={},
        constraints=OptimizationConstraints(max_distinct_rotations=limit),
    )
    fields, rows = [], []
    for field_id, candidates in choices.items():
        locked_id = candidates[0].ref.to_id() if field_id in locked else None
        fields.append(
            FieldRecord(
                id=field_id,
                farm_id="farm",
                name=field_id,
                area_ha=1,
                db2=0,
                n_load=0,
                leaching=0,
                rotation_id=locked_id,
                allowed_rotation_ids=[locked_id] if locked_id else [],
            )
        )
        rows.append(SimulationFieldCandidates(field_id=field_id, jbnr=1, candidates=candidates))
    snapshot = PreparedSnapshot(simulation, fields, rows, {}, {})
    if yearly:
        # Candidates already contain the calendar-year plans to choose between.
        with patch.object(orchestrator, "_shift_count", return_value=1):
            result = orchestrator.run_yearly_optimization(
                "farm", "sim", 5, {}, None, frozenset(), "", snapshot=snapshot
            )
    else:
        result = orchestrator.run_optimization("farm", "sim", 5, frozenset(), "", snapshot=snapshot)
    return {f.id: f.rotation_id for f in result.fields}


class DistinctRotationTests(unittest.TestCase):
    def test_selects_rotations_jointly_and_counts_variants_once(self):
        fields = {
            "west": [candidate("A:1:100", (1, 2), 20), candidate("B:1:100", (1, 3), 19)],
            "east": [candidate("B:2+manuel-sy2:80", (3, 1), 20), candidate("A:1:80", (1, 2), 10)],
            "orchard": [candidate("permanent:200:100", (200,))],
        }
        for yearly in (False, True):
            with self.subTest(yearly=yearly):
                result = run(yearly, 1, fields, locked=["orchard"])
                self.assertEqual(result["west"], "B:1:100")
                self.assertEqual(result["east"], "B:2+manuel-sy2:80")
                self.assertEqual(result["orchard"], "permanent:200:100")
                unlimited = run(yearly, None, fields, locked=["orchard"])
                self.assertEqual(unlimited["west"], "A:1:100")
                self.assertEqual(unlimited["east"], result["east"])

    def test_locks_reserve_distinct_slots_and_exemption_is_per_sequence(self):
        fields = {
            "locked": [candidate("A:1:100", (1, 2))],
            "also_locked": [candidate("A:2:80", (2, 1))],
            "flat_lock": [candidate("C:1+manuel-ov[0:3]:80", (3,))],
            "reuse": [candidate("A:2:90", (2, 1), 10), candidate("B:2:90", (2, 3), 20)],
            "free": [candidate("B:mixed:80", (2, 3), 20), candidate("B:flat:80", (3,), 10)],
        }
        for yearly in (False, True):
            with self.subTest(yearly=yearly):
                result = run(yearly, 1, fields, locked=["locked", "also_locked", "flat_lock"])
                self.assertEqual(result["reuse"], "A:2:90")
                self.assertEqual(result["free"], "B:flat:80")
                with self.assertRaisesRegex(OptimizationInfeasibleError, "allerede 2"):
                    run(yearly, 1, fields, locked=["locked", "also_locked", "flat_lock", "free"])

    def test_zero_allows_only_single_crop_sequences(self):
        flat = candidate("custom:1:100", (3, 3), 10)
        mixed = candidate("custom:2:100", (3, 2), 20)
        for yearly in (False, True):
            with self.subTest(yearly=yearly):
                self.assertEqual(run(yearly, 0, {"f": [flat, mixed]}), {"f": "custom:1:100"})
                with self.assertRaisesRegex(OptimizationInfeasibleError, "højst 0"):
                    run(yearly, 0, {"f": [mixed]})
