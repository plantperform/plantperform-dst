import unittest
from unittest.mock import patch

from test_optimizer_lifecycle import candidate, field

from app.data import repository
from app.domain.optimization import OptimizationInfeasibleError, OptimizationSettings
from app.domain.rotation_candidate import RotationCandidateRef, RotationPositionOverride
from app.domain.simulation import Simulation
from app.services.rotations import afgroede_normer, saedskifte_library
from app.services.scenario import candidate_evaluator, options
from optimizer import orchestrator, preparation


class FieldCropRuleTests(unittest.TestCase):
    def setUp(self):
        self.simulation = Simulation(
            id="sim",
            farm_id="farm",
            name="Rules",
            created_at="2026-01-01",
            rotation_groups={},
            rotation_saedskiftevarianter=["1"],
            rotation_n_norm_procenter=["100"],
            optimization_settings={
                "fieldCropRules": {
                    "small": {"mode": "blacklist", "afgrodeKoder": [2]},
                    "narrow": {"mode": "whitelist", "afgrodeKoder": [1]},
                }
            },
        )
        self.fields = [field(name) for name in ("small", "narrow", "free")]
        self.enterContext(
            patch.object(saedskifte_library, "list_variants", return_value=["1", "2"])
        )
        self.enterContext(
            patch.object(
                saedskifte_library,
                "get_raw_rotation",
                # The more profitable rotation contains crop 2 once. Udlæg 2 is fine in either.
                side_effect=lambda group, variant: [(int(variant), 2, None)] + [(1, 2, None)] * 7,
            )
        )
        self.evaluate = self.enterContext(
            patch.object(candidate_evaluator, "evaluate_sequence_for_mark", side_effect=self.score)
        )

    @staticmethod
    def score(ref, codes, *args, **kwargs):
        result = candidate(200 if 2 in codes else 100)
        result.ref = ref
        result.active_len = len(codes)
        result.start_year = kwargs.get("start_year", 1)
        result.base_ref = kwargs.get("base_ref")
        result.overrides = kwargs.get("overrides", [])
        for year, code in zip(result.years, codes, strict=True):
            year.year.afgrode_kode = code
        return result

    def test_prunes_before_scoring_and_both_solvers_choose_only_eligible_rotations(self):
        snapshot = preparation.prepare(self.simulation, self.fields, {}, {})
        self.assertEqual(self.evaluate.call_count, 4)  # 1 + 1 + 2, rather than 2 per field
        for solved in (
            orchestrator.run_optimization("farm", "sim", 5, frozenset(), "", snapshot),
            orchestrator.run_yearly_optimization(
                "farm", "sim", 5, {}, None, frozenset(), "", snapshot
            ),
        ):
            for f in solved.fields:
                self.assertEqual(any(y.afgrode_kode == 2 for y in f.crop_rotation), f.id == "free")

    def test_four_year_area_bounds_respect_restrictions_beyond_year_four(self):
        # A late crop can be shifted into the plan only on an unrestricted field.
        self.simulation.optimization_settings.long_simulation = False
        with (
            patch.object(afgroede_normer, "lookup_crop_params", return_value={}),
            patch.object(
                saedskifte_library,
                "get_raw_rotation",
                side_effect=lambda group, variant: [(1, None, None)] * 4
                + [(int(variant), None, None)] * 2
                + [(None, None, None)] * 2,
            ),
        ):
            bounds = options.contributions(self.simulation, self.fields, {})

        for field_id in ("small", "narrow"):
            self.assertEqual([row["afgrode_kode"] for row in bounds[field_id]], [1])
        late = next(row for row in bounds["free"] if row["afgrode_kode"] == 2)
        self.assertEqual(late["max_average_ha"], 0)
        self.assertEqual(late["max_ha_by_year"], (2, 2, 2, 2))
        self.assertEqual(late["yearly_max_average_ha"], 1)

    def test_shifted_manual_edit_cannot_reintroduce_a_forbidden_crop(self):
        # Replacing position zero removes the only forbidden crop, but only for start year 1.
        ref = RotationCandidateRef(saedskiftevariant="1", variant="2", n_norm_pct="100")
        edited = candidate_evaluator.evaluate_with_overrides(
            ref,
            [RotationPositionOverride(position=0, afgrode_kode=1)],
            jbnr=4,
            driftsform="Konventionel",
            org_mineral_n=0,
            mineralsk_andel_pct=100,
            only_organic=False,
        )
        snapshot = preparation.prepare(
            self.simulation,
            self.fields[:1],
            {"small": {"manual_candidate": edited.model_dump(mode="json")}},
            {},
        )
        self.evaluate.reset_mock()
        built = orchestrator.build_yearly_input(
            "farm", "sim", 5, {}, None, frozenset(), "", snapshot=snapshot
        )
        options = built.options_by_field_id["small"]
        shifts = [o.candidate.start_year for o in options if o.candidate.overrides]
        self.assertEqual(shifts, [1])
        self.assertTrue(all(2 not in call.args[1] for call in self.evaluate.call_args_list))

    def test_yearly_run_keeps_an_edit_that_is_allowed_at_another_start_year(self):
        self.enterContext(patch.object(saedskifte_library, "list_variants", return_value=["2"]))
        ref = RotationCandidateRef(saedskiftevariant="1", variant="2", n_norm_pct="100")
        edited = candidate_evaluator.evaluate_with_overrides(
            ref,
            [RotationPositionOverride(position=0, afgrode_kode=1)],
            jbnr=4,
            driftsform="Konventionel",
            org_mineral_n=0,
            mineralsk_andel_pct=100,
            only_organic=False,
            start_year=2,
        )
        setup = {"small": {"manual_candidate": edited.model_dump(mode="json")}}
        with self.assertRaisesRegex(OptimizationInfeasibleError, "small"):
            preparation.prepare(self.simulation, self.fields[:1], setup, {})
        snapshot = preparation.prepare(self.simulation, self.fields[:1], setup, {}, yearly=True)
        built = orchestrator.build_yearly_input(
            "farm", "sim", 5, {}, None, frozenset(), "", snapshot=snapshot
        )
        options = built.options_by_field_id["small"]
        self.assertEqual([o.candidate.start_year for o in options], [1])

    def test_permanent_crop_cannot_bypass_a_field_rule_on_first_run(self):
        context = {"jbnr": 4, "crop_history": {"2026": 2}}
        with (
            patch.object(repository, "_soil_data_for_context", return_value=None),
            patch.object(repository, "_real_history_for_context", return_value={}),
            patch.object(repository, "is_permanent_afgrode", return_value=True),
            self.assertRaisesRegex(OptimizationInfeasibleError, "small"),
        ):
            preparation.prepare(self.simulation, self.fields[:1], {}, {"small": context})
        self.evaluate.assert_not_called()

    def test_listed_saedskifte_survives_deduplication_and_others_are_rejected(self):
        self.simulation.rotation_saedskiftevarianter = ["1", "2"]
        self.simulation.optimization_settings = OptimizationSettings.model_validate(
            {
                "fieldCropRules": {
                    "small": {"mode": "blacklist", "afgrodeKoder": [], "saedskiftevarianter": ["2"]}
                }
            }
        )
        snapshot = preparation.prepare(self.simulation, self.fields, {}, {})
        solved = orchestrator.run_optimization("farm", "sim", 5, frozenset(), "", snapshot)
        chosen = {f.id: f.rotation_id.split(":")[0] for f in solved.fields}
        self.assertEqual((chosen["small"], chosen["free"]), ("2", "1"))
        self.enterContext(patch.object(afgroede_normer, "lookup_crop_params", return_value={}))
        self.assertTrue(options.contributions(self.simulation, self.fields[:1], {})["small"])
        self.assertIsNone(
            candidate_evaluator.evaluate_with_overrides(
                RotationCandidateRef(saedskiftevariant="1", variant="2", n_norm_pct="100"),
                [],
                jbnr=4,
                driftsform="Konventionel",
                org_mineral_n=0,
                mineralsk_andel_pct=100,
                only_organic=False,
                crop_rule=self.simulation.optimization_settings.field_crop_rules["small"],
            )
        )

    def test_small_field_rule_joins_the_fields_own_rule_below_the_limit_only(self):
        settings = OptimizationSettings.model_validate(
            {
                "fieldCropRules": {
                    "small": {
                        "mode": "blacklist",
                        "afgrodeKoder": [3],
                        "saedskiftevarianter": ["1", "2"],
                    },
                    "narrow": {"mode": "whitelist", "afgrodeKoder": [1, 2]},
                    "exempt": {
                        "mode": "blacklist",
                        "afgrodeKoder": [],
                        "exemptFromSmallFieldRule": True,
                    },
                    "exempt-narrow": {
                        "mode": "blacklist",
                        "afgrodeKoder": [3],
                        "exemptFromSmallFieldRule": True,
                    },
                },
                "smallFieldRule": {
                    "areaBelowHa": 2.5,
                    "afgrodeKoder": [2],
                    "saedskiftevarianter": ["2", "3"],
                },
            }
        )

        def rule_for(name, area=2.0, locks=(), permanent=False, rotation=None):
            f = field(name).model_copy(
                update={
                    "area_ha": area,
                    "allowed_rotation_ids": list(locks),
                    "rotation_id": rotation,
                }
            )
            rule = settings.crop_rule_for(f, permanent=permanent)
            return rule and (rule.mode, rule.afgrode_koder, rule.saedskiftevarianter)

        self.assertEqual(rule_for("free"), ("blacklist", {2}, {"2", "3"}))
        self.assertEqual(rule_for("small"), ("blacklist", {2, 3}, {"2"}))
        self.assertEqual(rule_for("narrow"), ("whitelist", {1}, {"2", "3"}))
        self.assertEqual(rule_for("small", area=2.5), ("blacklist", {3}, {"1", "2"}))
        self.assertEqual(rule_for("exempt"), ("blacklist", set(), None))
        self.assertEqual(rule_for("exempt-narrow"), ("blacklist", {3}, None))
        self.assertIsNone(rule_for("free", locks=["1:2:100"]))
        self.assertIsNone(rule_for("free", permanent=True))
        self.assertIsNone(rule_for("free", rotation="permanent:252:100"))

    def test_small_field_rule_reaches_both_solvers_and_spares_larger_fields(self):
        self.simulation.optimization_settings = OptimizationSettings.model_validate(
            {"smallFieldRule": {"areaBelowHa": 3, "afgrodeKoder": [2]}}
        )
        fields = [field("small"), field("large").model_copy(update={"area_ha": 3})]
        snapshot = preparation.prepare(self.simulation, fields, {}, {})
        for solved in (
            orchestrator.run_optimization("farm", "sim", 5, frozenset(), "", snapshot),
            orchestrator.run_yearly_optimization(
                "farm", "sim", 5, {}, None, frozenset(), "", snapshot
            ),
        ):
            for f in solved.fields:
                self.assertEqual(any(y.afgrode_kode == 2 for y in f.crop_rotation), f.id == "large")

    def test_small_field_rule_leaves_a_permanent_crop_to_its_automatic_lock(self):
        self.simulation.optimization_settings = OptimizationSettings.model_validate(
            {"smallFieldRule": {"areaBelowHa": 3, "afgrodeKoder": [2]}}
        )
        context = {"jbnr": 4, "crop_history": {"2026": 2}}
        with (
            patch.object(repository, "_soil_data_for_context", return_value=None),
            patch.object(repository, "_real_history_for_context", return_value={}),
            patch.object(repository, "is_permanent_afgrode", return_value=True),
            patch.object(
                repository, "generate_permanent_crop_candidate", side_effect=LookupError("locked")
            ),
            self.assertRaisesRegex(LookupError, "locked"),
        ):
            preparation.prepare(self.simulation, [field("free")], {}, {"free": context})

    def test_empty_whitelist_and_incompatible_lock_name_the_field(self):
        self.simulation.optimization_settings = OptimizationSettings.model_validate(
            {"fieldCropRules": {"small": {"mode": "whitelist", "afgrodeKoder": []}}}
        )
        for locks in ([], ["1:2:100"]):
            f = self.fields[0].model_copy(
                update={"allowed_rotation_ids": locks, "rotation_id": "1:2:100"}
            )
            with (
                self.subTest(locks=locks),
                self.assertRaisesRegex(OptimizationInfeasibleError, "small"),
            ):
                preparation.prepare(self.simulation, [f], {}, {})
        self.evaluate.assert_not_called()
