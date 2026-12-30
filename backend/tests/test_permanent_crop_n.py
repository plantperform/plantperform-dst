import os
import unittest
from unittest.mock import patch

from pydantic import ValidationError

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql+psycopg://dst2:dst2@localhost:5432/dst2",
)

from app.api.v0 import rotation_candidates
from app.domain.rotation_candidate import RotationCandidateRef
from app.domain.simulation import PERMANENT_CROP_N_ABOVE_NORM, GodningSettings
from app.services.rotations import autumn_n
from app.services.scenario import candidate_evaluator

VAARBYG = 1
PERMANENT_GRAES = 250
JULETRAEER = 583
UDEN_NORM = 305

NORMS = {
    VAARBYG: {"n_norm": 136.0, "forfrugtsvaerdi": 0.0, "indregn_ffv": True},
    PERMANENT_GRAES: {
        "n_norm": 30.0, "forfrugtsvaerdi": 0.0, "indregn_ffv": True,
        "udbyttenorm": 800.0, "udbytteenhed": "FE/ha",
    },
    JULETRAEER: {"n_norm": 90.0, "forfrugtsvaerdi": 0.0, "indregn_ffv": True},
}


def fake_lookup_norm(crop_code, jb_nr, irrigated=False, only_organic=False):
    return NORMS.get(crop_code)


class GodningSettingsTests(unittest.TestCase):
    def test_the_plan_pairs_each_crop_with_its_n(self) -> None:
        godning = GodningSettings(
            permanent_crop_n=[
                {"afgrode_kode": JULETRAEER, "kg_n_ha": 40.0},
                {"afgrode_kode": PERMANENT_GRAES, "kg_n_ha": 80.0},
            ]
        )
        self.assertEqual(
            godning.permanent_n_plan(), ((JULETRAEER, 40.0), (PERMANENT_GRAES, 80.0))
        )

    def test_no_entries_means_no_plan(self) -> None:
        self.assertEqual(GodningSettings().permanent_n_plan(), ())

    def test_a_crop_can_only_be_set_once(self) -> None:
        entry = {"afgrode_kode": JULETRAEER, "kg_n_ha": 40.0}
        with self.assertRaises(ValidationError):
            GodningSettings(permanent_crop_n=[entry, entry])

    def test_the_n_cannot_be_negative(self) -> None:
        with self.assertRaises(ValidationError):
            GodningSettings(permanent_crop_n=[{"afgrode_kode": JULETRAEER, "kg_n_ha": -1}])

    def test_evaluation_args_give_the_worker_the_plan(self) -> None:
        godning = GodningSettings(
            permanent_crop_n=[{"afgrode_kode": JULETRAEER, "kg_n_ha": 40.0}]
        )
        simulation = unittest.mock.MagicMock(godning=godning)
        args = candidate_evaluator.evaluation_args(simulation, None, 4, None, None)
        self.assertEqual(args["permanent_n"], ((JULETRAEER, 40.0),))
        self.assertNotIn("permanent_crop_n", args)


class ComputeNInputsTests(unittest.TestCase):
    def setUp(self) -> None:
        candidate_evaluator.compute_n_inputs.cache_clear()
        self.addCleanup(candidate_evaluator.compute_n_inputs.cache_clear)
        patcher = patch.object(
            candidate_evaluator.afgroede_normer, "lookup_norm", fake_lookup_norm,
        )
        patcher.start()
        self.addCleanup(patcher.stop)

    def inputs(self, crop, n_kg_ha, org=0.0, only_organic=False, drift="Konventionel", pct=100.0):
        return candidate_evaluator.compute_n_inputs(
            crop, crop, None, 1, pct, org, 70.0, only_organic, False, drift, n_kg_ha=n_kg_ha,
        )

    def test_the_crop_gets_the_set_n_instead_of_its_norm(self) -> None:
        result = self.inputs(JULETRAEER, 40.0)
        self.assertEqual(result["mncs"], 40.0)
        self.assertEqual(result["n_norm"], 90.0)

    def test_the_set_n_may_exceed_the_norm(self) -> None:
        result = self.inputs(PERMANENT_GRAES, 130.0)
        self.assertEqual(result["mncs"], 130.0)

    def test_the_set_n_ignores_the_n_norm_level(self) -> None:
        # Vårbyg has a yield-response curve, so the level cuts its norm.
        self.assertEqual(self.inputs(VAARBYG, None, pct=80.0)["mncs"], 108.8)
        self.assertEqual(self.inputs(VAARBYG, 80.0, pct=80.0)["mncs"], 80.0)

    def test_without_a_set_n_the_norm_applies(self) -> None:
        result = self.inputs(PERMANENT_GRAES, None)
        self.assertEqual(result["mncs"], 30.0)

    def test_husdyrgoedning_covers_the_set_n_up_to_its_limit(self) -> None:
        result = self.inputs(PERMANENT_GRAES, 80.0, org=50.0)
        self.assertEqual(result["mncs"], 80.0)
        self.assertEqual(result["org_mineral_n_applied"], 50.0)

    def test_oekologisk_covers_the_set_n_with_husdyrgoedning(self) -> None:
        result = self.inputs(PERMANENT_GRAES, 80.0, only_organic=True, drift="Økologisk")
        self.assertEqual(result["mncs"], 80.0)
        self.assertEqual(result["org_mineral_n_applied"], 80.0)

    def test_a_crop_without_a_norm_is_left_alone(self) -> None:
        result = self.inputs(UDEN_NORM, 40.0)
        self.assertEqual(result["mncs"], 0.0)
        self.assertIsNone(result["n_norm"])


class EvaluateSequenceTests(unittest.TestCase):
    def setUp(self) -> None:
        candidate_evaluator.compute_n_inputs.cache_clear()
        self.addCleanup(candidate_evaluator.compute_n_inputs.cache_clear)
        self.leaching_inputs: dict[int, dict] = {}
        self.db_inputs: dict[int, list[dict]] = {}
        patchers = [
            patch.object(candidate_evaluator.afgroede_normer, "lookup_norm", fake_lookup_norm),
            patch.object(candidate_evaluator.afgroede_normer, "lookup_nfix", return_value=0.0),
            patch.object(
                candidate_evaluator.afgroede_normer,
                "lookup_crop_params",
                return_value={"navn": "Afgrøde"},
            ),
            patch.object(
                candidate_evaluator.afgroede_normer,
                "catch_crop_preceding_crop_value",
                return_value=0.0,
            ),
            patch.object(
                candidate_evaluator.bridge_v2,
                "evaluate_leaching_position",
                side_effect=self.leaching,
            ),
            patch.object(candidate_evaluator, "calculate_db", side_effect=self.db),
        ]
        for patcher in patchers:
            patcher.start()
            self.addCleanup(patcher.stop)

    def leaching(self, **values) -> dict:
        self.leaching_inputs[values["y"]] = values
        return {"L_nuar": 10.0}

    def db(self, code, *args, **values) -> dict:
        self.db_inputs.setdefault(code, []).append(values)
        return {"db": 0.0, "udbytte": 0.0, "udbytteenhed": ""}

    def evaluate(self, crops, permanent_n=()):
        count = len(crops)
        return candidate_evaluator.evaluate_sequence_for_mark(
            RotationCandidateRef(saedskiftevariant="test", variant="1", n_norm_pct="100"),
            [crops[index % count] for index in range(8)],
            [None] * 8,
            [None] * 8,
            count,
            1,
            "Konventionel",
            0.0,
            70.0,
            False,
            permanent_n=permanent_n,
        )

    def position(self, index: int) -> dict:
        return self.leaching_inputs[candidate_evaluator.START_CALENDAR_YEAR + index]

    def test_every_position_of_the_crop_gets_the_set_n(self) -> None:
        result = self.evaluate([PERMANENT_GRAES], permanent_n=((PERMANENT_GRAES, 80.0),))

        for index in range(8):
            self.assertEqual(self.position(index)["mncs"], 80.0)
        self.assertEqual(result.years[0].tildelt_handelsgodning_kgn_ha, 80.0)
        self.assertEqual(result.years[0].afgrode_norm_kgn_ha, 30.0)

    def test_the_set_n_reaches_the_costs(self) -> None:
        self.evaluate([PERMANENT_GRAES], permanent_n=((PERMANENT_GRAES, 80.0),))

        self.assertEqual(self.db_inputs[PERMANENT_GRAES][0]["mncs"], 80.0)

    def test_only_the_set_crop_changes_in_a_rotation(self) -> None:
        self.evaluate([VAARBYG, PERMANENT_GRAES], permanent_n=((PERMANENT_GRAES, 80.0),))

        self.assertEqual(self.position(0)["mncs"], 136.0)
        self.assertEqual(self.position(1)["mncs"], 80.0)

    def test_without_a_plan_the_norm_applies(self) -> None:
        self.evaluate([PERMANENT_GRAES])

        self.assertEqual(self.position(0)["mncs"], 30.0)


class PermanentCropsEndpointTests(unittest.TestCase):
    def list_crops(self, codes, **query):
        permanent = {PERMANENT_GRAES, JULETRAEER, UDEN_NORM}
        self.economics_driftsform = []

        def fake_mangler_oekonomi(code, driftsform):
            self.economics_driftsform.append(driftsform)
            return code == JULETRAEER

        with (
            patch.object(
                rotation_candidates.afgroede_normer,
                "is_permanent_afgrode",
                lambda code: code in permanent,
            ),
            patch.object(rotation_candidates.afgroede_normer, "lookup_norm", fake_lookup_norm),
            patch.object(
                rotation_candidates.afgroede_normer,
                "lookup_crop_params",
                lambda code: {"navn": f"Afgrøde {code}"},
            ),
            patch.object(rotation_candidates, "mangler_oekonomi", fake_mangler_oekonomi),
        ):
            return rotation_candidates.list_permanent_crops(None, afgrode_kode=codes, **query)

    def test_lists_the_permanent_crops_with_a_norm(self) -> None:
        options = self.list_crops([JULETRAEER, PERMANENT_GRAES, UDEN_NORM, VAARBYG], jbnr=[4])

        self.assertEqual([option.afgrode_kode for option in options], [PERMANENT_GRAES, JULETRAEER])
        graes, juletraeer = options
        self.assertEqual(graes.navn, "Afgrøde 250")
        self.assertEqual((graes.norm_min_kg_n_ha, graes.norm_max_kg_n_ha), (30.0, 30.0))
        self.assertEqual(graes.max_kg_n_ha, 30.0 + PERMANENT_CROP_N_ABOVE_NORM)
        self.assertEqual((graes.udbyttenorm, graes.udbytteenhed), (800.0, "FE/ha"))
        self.assertTrue(graes.har_oekonomi)
        self.assertIsNone(juletraeer.udbyttenorm)
        self.assertFalse(juletraeer.har_oekonomi)

    def test_the_norm_range_covers_the_given_soil_types(self) -> None:
        with patch.object(autumn_n, "norm_range", return_value=(90.0, 110.0)):
            options = self.list_crops([JULETRAEER], jbnr=[1, 7])

        self.assertEqual(options[0].max_kg_n_ha, 110.0 + PERMANENT_CROP_N_ABOVE_NORM)

    def test_without_codes_nothing_is_listed(self) -> None:
        self.assertEqual(self.list_crops(None), [])

    def test_the_economics_follow_the_driftsform_not_the_goedning_choice(self) -> None:
        self.list_crops([PERMANENT_GRAES], only_organic=True)
        self.assertEqual(self.economics_driftsform, ["Konventionel"])

        self.list_crops([PERMANENT_GRAES], oekologisk=True)
        self.assertEqual(self.economics_driftsform, ["Økologisk"])


if __name__ == "__main__":
    unittest.main()
