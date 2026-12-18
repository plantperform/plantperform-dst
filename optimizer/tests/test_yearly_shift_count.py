import os
import unittest
from dataclasses import replace
from unittest.mock import patch
from uuid import uuid4

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql+psycopg://dst2:dst2@localhost:5432/dst2",
)

from app.data.optimizer_inputs import optimizer_input, parse_optimizer_input
from app.domain.field import FieldRecord
from app.domain.optimization import YearlyOptimizeSimulationRequest
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationPositionOverride,
    RotationYear,
    SimulationFieldCandidates,
)
from app.domain.simulation import CropAreaLimit, Simulation
from app.services.scenario import candidate_evaluator as evaluator
from optimizer import orchestrator
from optimizer.engine import solve
from optimizer.models import (
    ConstraintsInput,
    FieldInput,
    OptimizationInput,
    YearlyConstraintsInput,
    YearlyFieldInput,
    YearlyOptimizationInput,
)
from optimizer.worker import yearly_caps
from optimizer.yearly_engine import solve_yearly

EMPTY = (None, None, None)

# Library rotations as get_raw_rotation returns them: eight positions, padded
# with empty positions after the rotation's own length.
RAW_ROTATIONS = {
    ("3aar", "1"): [(1, None, None), (11, None, None), (22, None, None)] + [EMPTY] * 5,
    ("8aar", "1"): [(code, None, None) for code in (1, 11, 22, 1, 11, 22, 10, 14)],
    ("brak", "1"): [(310, None, None)] + [EMPTY] * 7,
}


def fake_get_raw_rotation(saedskifte, variant):
    return RAW_ROTATIONS.get((saedskifte, variant), [EMPTY] * 8)


def _candidate(
    saedskiftevariant: str,
    overrides: list[RotationPositionOverride] | None = None,
    base_ref: RotationCandidateRef | None = None,
) -> RotationCandidateEvaluation:
    return RotationCandidateEvaluation(
        ref=RotationCandidateRef(
            saedskiftevariant=saedskiftevariant,
            variant="1",
            n_norm_pct="100",
        ),
        base_ref=base_ref,
        overrides=overrides or [],
        # generate_rotation always cycles the rotation out to eight positions.
        active_len=8,
        years=[
            RotationCandidateYearResult(
                year=RotationYear(afgrode_kode=1, afgrode_navn="1"),
                leaching_kg_n_ha=0,
                leaching_detail={},
                db_kr_ha=0,
                db_detail={},
            )
            for _ in range(8)
        ],
        avg_leaching_kg_n_ha=0,
        avg_db_kr_ha=0,
        avg_fen=0,
    )


class ShiftCountTests(unittest.TestCase):
    def setUp(self) -> None:
        patcher = patch.object(
            orchestrator.saedskifte_library,
            "get_raw_rotation",
            fake_get_raw_rotation,
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_short_rotation_is_shifted_through_its_own_length(self) -> None:
        self.assertEqual(orchestrator._shift_count(_candidate("3aar")), 3)

    def test_one_year_rotation_has_a_single_start_year(self) -> None:
        self.assertEqual(orchestrator._shift_count(_candidate("brak")), 1)

    def test_eight_year_rotation_keeps_eight_start_years(self) -> None:
        self.assertEqual(orchestrator._shift_count(_candidate("8aar")), 8)

    def test_shifted_candidate_uses_its_base_rotation(self) -> None:
        base_ref = RotationCandidateRef(saedskiftevariant="3aar", variant="1", n_norm_pct="100")
        self.assertEqual(
            orchestrator._shift_count(_candidate("3aar+manuel-x", base_ref=base_ref)),
            3,
        )

    def test_manual_overrides_keep_all_eight_start_years(self) -> None:
        override = RotationPositionOverride(position=4, afgrode_kode=263)
        self.assertEqual(orchestrator._shift_count(_candidate("3aar", [override])), 8)

    def test_unknown_rotation_falls_back_to_active_len(self) -> None:
        self.assertEqual(orchestrator._shift_count(_candidate("permanent")), 8)


class ShortPlanningWindowTests(unittest.TestCase):
    def setUp(self):
        self.field = FieldRecord(
            id="field",
            farm_id="farm",
            name="Field",
            area_ha=1,
            kystvand_id=3,
            db2=0,
            n_load=0,
            leaching=0,
            kvotegivende=True,
        )
        self.ref = RotationCandidateRef(saedskiftevariant="7", variant="1", n_norm_pct="100")
        self.raw = self.enterContext(
            patch.object(orchestrator.saedskifte_library, "get_raw_rotation")
        )
        evaluator.compute_n_inputs.cache_clear()
        self.addCleanup(evaluator.compute_n_inputs.cache_clear)
        self.enterContext(patch.object(evaluator.afgroede_normer, "lookup_norm", return_value=None))
        self.enterContext(patch.object(evaluator.afgroede_normer, "lookup_nfix", return_value=0))
        self.enterContext(
            patch.object(evaluator.afgroede_normer, "lookup_crop_params", return_value={})
        )
        self.enterContext(
            patch.object(
                evaluator.afgroede_normer, "catch_crop_preceding_crop_value", return_value=0
            )
        )
        self.enterContext(
            patch.object(
                evaluator.bridge_v2,
                "evaluate_leaching_position",
                side_effect=lambda **kw: {"L_nuar": kw["afgrode_kode"]},
            )
        )
        self.enterContext(
            patch.object(
                evaluator,
                "calculate_db",
                side_effect=lambda code, *args, **kw: {
                    "db": code * 10,
                    "udbytteenhed": "FE/ha",
                    "udbytte": code,
                },
            )
        )

    def candidate(self, codes, years=4):
        self.raw.return_value = [(code, None, None) for code in codes] + [EMPTY] * (8 - len(codes))
        full = evaluator.evaluate_candidate_for_mark(
            self.ref,
            4,
            "Konventionel",
            0,
            70,
            False,
            planning_years=years,
        )
        row = SimulationFieldCandidates(field_id=self.field.id, jbnr=4, candidates=[full])
        return parse_optimizer_input(optimizer_input(row)).candidates[0]

    def expand(self, candidate, years):
        simulation = Simulation(
            id="sim", farm_id="farm", name="Test", created_at="2026-10-14",
            optimization_settings={"long_simulation": years == 8},
        )
        return orchestrator._expand_yearly_options(
            self.field,
            SimulationFieldCandidates(field_id=self.field.id, jbnr=4, candidates=[candidate]),
            simulation,
        )

    def test_all_starts_of_one_to_eight_year_cycles_match_the_first_four_of_eight(self):
        for length in range(1, 9):
            with self.subTest(length=length):
                codes = (1, 11, 22, 14, 10, 31, 101, 151)[:length]
                short = self.expand(self.candidate(codes), 4)
                long = self.expand(self.candidate(codes, 8), 8)
                self.assertEqual(len(short), length)
                for start, (a, b) in enumerate(zip(short, long, strict=True)):
                    self.assertEqual(a.id, b.id)
                    self.assertEqual(a.candidate.start_year, start + 1)
                    self.assertEqual(a.candidate.rotation_codes, (codes * 9)[start : start + 8])
                    self.assertEqual(a.years, b.years[:4])
                    self.assertEqual(a.db2_by_year, b.db2_by_year[:4])
                    self.assertEqual(a.n_load_by_year, b.n_load_by_year[:4])
                    self.assertEqual(a.fen, sum(b.fen_by_year[:4]) / 4)

    def test_solver_can_require_a_late_start_without_constraining_year_five(self):
        options = self.expand(self.candidate((11, 11, 11, 11, 11, 11, 11, 1)), 4)
        request = YearlyOptimizeSimulationRequest(
            expected_revision=0,
            run_id=uuid4(),
            max_n_load_by_kystvandopland=[
                {"kystvand_id": 3, "max_n_load_by_year": {2027: 1, 2031: 0}}
            ],
        )
        caps = yearly_caps(request, (2027, 2028, 2029, 2030))
        self.assertEqual(caps[3], (1, None, None, None))
        problem = YearlyOptimizationInput(
            fields=(YearlyFieldInput(self.field.id, 1, 3, options),),
            constraints=YearlyConstraintsInput(
                max_n_load_by_kystvandopland_and_year=caps,
                db2_swing_pct=None,
                min_fen=1,
                max_fen=11,
                crop_area_limits=(CropAreaLimit(afgrode_kode=11, max_area_ha=1),),
            ),
            time_limit_seconds=5,
            planning_years=4,
        )
        result = solve_yearly(problem, require_solution=True)
        self.assertEqual(result.assignments[0].rotation_id, options[7].id)
        self.assertEqual(result.total_db2_by_year, (10, 110, 110, 110))
        self.assertEqual(result.total_db2, 85)
        self.assertEqual(result.total_n_load_kg, 8.5)
        self.assertEqual(result.db2_upper_bound, 85)
        tight = replace(problem.constraints, db2_swing_pct=10)
        infeasible = solve_yearly(replace(problem, constraints=tight))
        self.assertEqual(infeasible.status, "INFEASIBLE")
        self.assertEqual(infeasible.total_n_load_by_year, (0,) * 4)

    def test_tail_counts_for_exclusions_and_rotation_limits_but_not_average_crop_area(self):
        candidate = self.candidate((1, 1, 1, 1, 11))
        self.assertFalse(orchestrator._build_options(self.field, [candidate], frozenset({11})))
        options = orchestrator._build_options(self.field, [candidate])
        problem = OptimizationInput(
            fields=(FieldInput(id=self.field.id, area_ha=1, kystvand_id=3, options=options),),
            constraints=ConstraintsInput(
                max_n_load_by_kystvandopland={},
                min_fen=None,
                max_fen=None,
                crop_area_limits=(CropAreaLimit(afgrode_kode=11, max_area_ha=0),),
            ),
            time_limit_seconds=5,
            planning_years=4,
        )
        self.assertEqual(solve(problem).total_db2, 10)
        banned = replace(problem.constraints, max_distinct_rotations=0)
        self.assertEqual(solve(replace(problem, constraints=banned)).status, "INFEASIBLE")
        fixed = orchestrator.yearly_field_contribution(self.field, candidate)
        self.assertEqual(fixed.counted_rotation, "7")
        self.assertEqual(fixed.crop_codes_by_year, (1,) * 4)

    def test_manual_shift_and_override_survive_a_horizon_change(self):
        self.candidate((1, 11, 22, 10, 14, 31))
        override = RotationPositionOverride(position=4, afgrode_kode=101)
        args = (self.ref, [override], 4, "Konventionel", 0, 70, False)
        short = evaluator.evaluate_with_overrides(*args, start_year=6, planning_years=4)
        long = evaluator.evaluate_with_overrides(*args, start_year=6, planning_years=8)
        self.assertEqual(short.ref, long.ref)
        self.assertEqual(short.years, long.years[:4])
        self.assertEqual(short.continuation_codes[0], 101)
        self.assertEqual(short.rotation_codes, long.rotation_codes)
        self.assertEqual(orchestrator._shift_count(short), 8)


if __name__ == "__main__":
    unittest.main()
