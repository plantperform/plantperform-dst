"""Afgrødeafstand: minimum years between crops of one group on a mark."""

import unittest
from unittest.mock import patch

from pydantic import ValidationError
from test_optimizer_lifecycle import candidate, field

from app.data import repository
from app.domain.optimization import (
    OptimizationInfeasibleError,
    OptimizationSettings,
    OptimizeSimulationResponse,
)
from app.domain.rotation_candidate import RotationCandidateRef, RotationPositionOverride
from app.domain.simulation import CropIntervalRule, OptimizationConstraints, Simulation
from app.services.optimization.crop_intervals import (
    compatible_shifts,
    describe_conflict,
    interval_conflicts,
    shifted_plan_codes,
)
from app.services.rotations import afgroede_normer, saedskifte_library
from app.services.scenario import candidate_evaluator
from optimizer import orchestrator, preparation

POTATO = 150
BARLEY = 1
EMPTY = (None, None, None)
POTATOES_EVERY_3RD = CropIntervalRule(afgrode_koder=[POTATO], min_years=3)
# A three-year library rotation with kartofler in its first year.
POTATO_ROTATION = [(POTATO, None, None), (BARLEY, None, None), (BARLEY, None, None)] + [EMPTY] * 5


class IntervalRuleTests(unittest.TestCase):
    def test_history_before_the_plan_counts(self) -> None:
        plan = [POTATO, BARLEY, BARLEY, POTATO, BARLEY, BARLEY, POTATO, BARLEY]
        conflicts = interval_conflicts(plan, {"2026": POTATO}, [POTATOES_EVERY_3RD])
        self.assertEqual([(c.previous_year, c.year) for c in conflicts], [(2026, 2027)])
        self.assertEqual(interval_conflicts(plan, {"2025": BARLEY}, [POTATOES_EVERY_3RD]), [])

    def test_planned_years_do_not_count_against_each_other(self) -> None:
        plan = [BARLEY, POTATO, BARLEY, POTATO, BARLEY, BARLEY, BARLEY, BARLEY]
        self.assertEqual(interval_conflicts(plan, {}, [POTATOES_EVERY_3RD]), [])
        conflicts = interval_conflicts(plan, {"2026": POTATO}, [POTATOES_EVERY_3RD])
        self.assertEqual([(c.previous_year, c.year) for c in conflicts], [(2026, 2028)])

    def test_group_members_count_as_the_same_crop(self) -> None:
        rule = CropIntervalRule(afgrode_koder=[30, 31], min_years=5)
        conflicts = interval_conflicts([31, 1, 1, 1, 1, 1, 1, 1], {"2024": 30}, [rule])
        self.assertEqual(len(conflicts), 1)
        self.assertEqual(
            describe_conflict(conflicts[0], {30: "Ærter", 31: "Hestebønner"}),
            "Ærter og Hestebønner i 2024 og igen i 2027 (mindst 5 år imellem)",
        )

    def test_years_without_a_crop_never_conflict(self) -> None:
        plan = [POTATO, None, None, None, None, None, None, None]
        self.assertEqual(interval_conflicts(plan, {"2026": None}, [POTATOES_EVERY_3RD]), [])
        self.assertEqual(interval_conflicts(plan, None, []), [])

    def test_shifts_follow_the_library_start_year(self) -> None:
        codes = [POTATO, BARLEY, BARLEY]
        self.assertEqual(shifted_plan_codes(codes, 1)[:4], [POTATO, BARLEY, BARLEY, POTATO])
        self.assertEqual(shifted_plan_codes(codes, 2)[:4], [BARLEY, BARLEY, POTATO, BARLEY])
        self.assertEqual(compatible_shifts(codes, 3, {"2026": POTATO}, [POTATOES_EVERY_3RD]), [2])
        self.assertEqual(
            compatible_shifts(codes, 3, {"2025": POTATO}, [POTATOES_EVERY_3RD]), [2, 3]
        )
        # Without history every start year fits: the plan is not checked
        # against itself. With kartofler in 2026 no start of a three-year
        # sædskifte keeps four years' distance.
        too_tight = CropIntervalRule(afgrode_koder=[POTATO], min_years=4)
        self.assertEqual(compatible_shifts(codes, 3, {}, [too_tight]), [1, 2, 3])
        self.assertEqual(compatible_shifts(codes, 3, {"2026": POTATO}, [too_tight]), [])


class IntervalRuleModelTests(unittest.TestCase):
    def test_wire_shape_and_defaults(self) -> None:
        constraints = OptimizationConstraints.model_validate(
            {"cropIntervalRules": [{"afgrodeKoder": [149, 150], "minYears": 4}]}
        )
        self.assertEqual(constraints.crop_interval_rules[0].min_years, 4)
        self.assertEqual(
            constraints.model_dump(mode="json", by_alias=True)["cropIntervalRules"],
            [{"afgrodeKoder": [149, 150], "minYears": 4}],
        )
        self.assertEqual(OptimizationConstraints().crop_interval_rules, [])
        self.assertEqual(
            OptimizeSimulationResponse.model_validate(
                {
                    "status": "OPTIMAL",
                    "objectiveDb2": 0,
                    "totalNLoadKg": 0,
                    "totalLeachingKg": 0,
                    "totalFen": 0,
                    "fields": [],
                    "assignments": [],
                }
            ).warnings,
            [],
        )

    def test_a_crop_belongs_to_one_rule_and_years_are_bounded(self) -> None:
        with self.assertRaises(ValidationError):
            OptimizationConstraints.model_validate(
                {
                    "cropIntervalRules": [
                        {"afgrodeKoder": [150], "minYears": 4},
                        {"afgrodeKoder": [150, 151], "minYears": 3},
                    ]
                }
            )
        with self.assertRaises(ValidationError):
            CropIntervalRule(afgrode_koder=[150], min_years=1)
        with self.assertRaises(ValidationError):
            CropIntervalRule(afgrode_koder=[], min_years=3)


class IntervalRulePreparationTests(unittest.TestCase):
    def setUp(self):
        self.simulation = Simulation(
            id="sim",
            farm_id="farm",
            name="Afstand",
            created_at="2026-01-01",
            rotation_groups={},
            rotation_saedskiftevarianter=["1"],
            rotation_n_norm_procenter=["100"],
            constraints={"cropIntervalRules": [{"afgrodeKoder": [POTATO], "minYears": 3}]},
            optimization_settings=OptimizationSettings(),
        )
        self.enterContext(patch.object(saedskifte_library, "list_variants", return_value=["1"]))
        self.enterContext(
            patch.object(saedskifte_library, "get_raw_rotation", return_value=POTATO_ROTATION)
        )
        self.enterContext(patch.object(repository, "_soil_data_for_context", return_value=None))
        self.enterContext(patch.object(repository, "_real_history_for_context", return_value={}))
        self.enterContext(patch.object(repository, "is_permanent_afgrode", return_value=False))
        self.enterContext(
            patch.object(
                afgroede_normer, "crop_names_from_normer", return_value={POTATO: "Kartofler"}
            )
        )
        self.evaluate = self.enterContext(
            patch.object(candidate_evaluator, "evaluate_sequence_for_mark", side_effect=self.score)
        )

    @staticmethod
    def score(ref, codes, *args, **kwargs):
        result = candidate(100)
        result.ref = ref
        result.active_len = len(codes)
        result.start_year = kwargs.get("start_year", 1)
        result.base_ref = kwargs.get("base_ref")
        result.overrides = kwargs.get("overrides", [])
        for year, code in zip(result.years, codes, strict=True):
            year.year.afgrode_kode = code
        return result

    @staticmethod
    def context(**history):
        return {"jbnr": 4, "crop_history": history}

    def test_a_rotation_too_close_to_the_history_is_offered_from_a_later_start_year(self):
        fields = [field("recent"), field("older"), field("clean")]
        contexts = {
            "recent": self.context(**{"2026": POTATO}),
            "older": self.context(**{"2025": POTATO}),
            "clean": self.context(**{"2026": BARLEY}),
        }
        snapshot = preparation.prepare(self.simulation, fields, {}, contexts)
        starts = {
            row.field_id: sorted(c.start_year for c in row.candidates)
            for row in snapshot.candidates
        }
        self.assertEqual(starts, {"recent": [2], "older": [2], "clean": [1]})
        shifted = next(row for row in snapshot.candidates if row.field_id == "recent")
        self.assertEqual(
            [y.year.afgrode_kode for y in shifted.candidates[0].years[:3]], [BARLEY, BARLEY, POTATO]
        )
        self.assertEqual(snapshot.warnings, [])

        for solved in (
            orchestrator.run_optimization("farm", "sim", 5, frozenset(), "", snapshot),
            orchestrator.run_yearly_optimization(
                "farm", "sim", 5, {}, None, frozenset(), "", snapshot
            ),
        ):
            by_id = {f.id: f for f in solved.fields}
            self.assertEqual(by_id["recent"].crop_rotation[0].afgrode_kode, BARLEY)
            self.assertEqual(by_id["clean"].crop_rotation[0].afgrode_kode, POTATO)
            self.assertEqual(set(solved.selected_candidates), {"recent", "older", "clean"})

    def test_an_old_edit_on_an_unlocked_mark_keeps_the_rule_too(self):
        # A "Rediger manuelt" edit left from an earlier lock puts kartofler in
        # 2027 on a mark that grew them in 2026. Optimér may not choose it;
        # the edit stays in the setup for a later run.
        library = RotationCandidateRef(saedskiftevariant="1", variant="1", n_norm_pct="100")
        edit = self.score(
            RotationCandidateRef(saedskiftevariant="1", variant="1+manuel", n_norm_pct="100"),
            [POTATO, POTATO, BARLEY, POTATO, BARLEY, BARLEY, POTATO, BARLEY],
            start_year=1,
            base_ref=library,
            overrides=[RotationPositionOverride(position=1, afgrode_kode=POTATO)],
        ).model_dump(mode="json")
        setups = {"recent": {"manual_candidate": edit}}
        contexts = {"recent": self.context(**{"2026": POTATO})}
        snapshot = preparation.prepare(self.simulation, [field("recent")], setups, contexts)
        row = snapshot.candidates[0]
        self.assertEqual(sorted(c.start_year for c in row.candidates), [2])
        self.assertEqual(snapshot.setup_fields["recent"]["manual_candidate"], edit)
        # The yearly run shifts the edit itself and keeps only the fitting years.
        yearly = preparation.prepare(
            self.simulation, [field("recent")], setups, contexts, yearly=True
        )
        built = orchestrator.build_yearly_input(
            "farm", "sim", 5, {}, None, frozenset(), "", snapshot=yearly
        )
        self.assertEqual(
            sorted(o.candidate.start_year for o in built.options_by_field_id["recent"]), [2]
        )

    def test_yearly_run_only_shifts_to_start_years_that_keep_the_rule(self):
        fields = [field("recent")]
        contexts = {"recent": self.context(**{"2026": POTATO})}
        snapshot = preparation.prepare(self.simulation, fields, {}, contexts, yearly=True)
        built = orchestrator.build_yearly_input(
            "farm", "sim", 5, {}, None, frozenset(), "", snapshot=snapshot
        )
        self.assertEqual(
            sorted(o.candidate.start_year for o in built.options_by_field_id["recent"]), [2]
        )

    def test_no_fitting_start_year_stops_the_run_and_names_the_crops(self):
        self.simulation.constraints = OptimizationConstraints.model_validate(
            {"cropIntervalRules": [{"afgrodeKoder": [POTATO], "minYears": 4}]}
        )
        # A three-year sædskifte can start no later than its third year, and
        # every start lands kartofler within three years of the 2026 crop.
        with self.assertRaisesRegex(
            OptimizationInfeasibleError, r"Marken tight.*Kartofler i 2026 og igen i 2027"
        ):
            preparation.prepare(
                self.simulation, [field("tight")], {}, {"tight": self.context(**{"2026": POTATO})}
            )
        self.evaluate.assert_not_called()

    def test_a_locked_rotation_is_kept_and_warned_about(self):
        locked = field("locked").model_copy(
            update={"rotation_id": "1:1:100", "allowed_rotation_ids": ["1:1:100"]}
        )
        snapshot = preparation.prepare(
            self.simulation, [locked], {}, {"locked": self.context(**{"2026": POTATO})}
        )
        self.assertEqual(
            snapshot.warnings,
            [
                "Marken locked er låst til et sædskifte, der ikke holder afgrødeafstanden: "
                "Kartofler i 2026 og igen i 2027 (mindst 3 år imellem)."
            ],
        )
        solved = orchestrator.run_optimization("farm", "sim", 5, frozenset(), "", snapshot)
        self.assertEqual(solved.fields[0].rotation_id, "1:1:100")


if __name__ == "__main__":
    unittest.main()
