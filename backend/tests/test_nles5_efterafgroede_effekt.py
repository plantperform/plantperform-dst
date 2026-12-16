"""The efterafgrøde effect (EEA) of a position under §§ 43-44 of BEK 1231/2026."""

import unittest

from app.services.nles5 import bridge_v2
from app.services.nles5.engine import (
    calculate_leaching,
    fdato_step_factor,
    majs_hoestdato_effekt,
    sample_crop_mapping,
)

EFTERAFGROEDE = {"eea": True, "ema": False, "ets": False}
INTET_VIRKEMIDDEL = {"eea": False, "ema": False, "ets": False}


class MajsHoestdatoTests(unittest.TestCase):
    def test_three_steps_by_harvest_date_and_no_effect_after_12_october(self) -> None:
        self.assertEqual(majs_hoestdato_effekt("1/9"), 0.28)
        self.assertEqual(majs_hoestdato_effekt("15/9"), 0.28)
        self.assertEqual(majs_hoestdato_effekt("16/9"), 0.19)
        self.assertEqual(majs_hoestdato_effekt("29/9"), 0.19)
        self.assertEqual(majs_hoestdato_effekt("30/9"), 0.10)
        self.assertEqual(majs_hoestdato_effekt("12/10"), 0.10)
        self.assertEqual(majs_hoestdato_effekt("13/10"), 0.0)
        self.assertEqual(majs_hoestdato_effekt("1/11"), 0.0)

    def test_unreadable_date_falls_back_to_the_default_interval(self) -> None:
        self.assertEqual(majs_hoestdato_effekt(""), 0.19)
        self.assertEqual(majs_hoestdato_effekt(None), 0.19)

    def test_step_factor_still_reads_dates_and_numbers(self) -> None:
        self.assertAlmostEqual(fdato_step_factor("24/8"), 42 / 45)
        self.assertEqual(fdato_step_factor("8/9"), 0.0)
        self.assertEqual(fdato_step_factor(0.5), 0.5)
        self.assertEqual(fdato_step_factor("ukendt"), 1.0)

    def test_engine_applies_the_majs_effect_without_a_date_factor(self) -> None:
        sample = {
            **sample_crop_mapping(),
            "EEA": 0.19, "Fdato": 1.0, "precision_dagsbasis": False, "EPJ": 0.0,
        }
        result = calculate_leaching(sample)
        self.assertEqual(result["Fdato_factor"], 1.0)
        self.assertAlmostEqual(result["L_nuar"], result["L"] * 0.81)


class EfterafgroedeEffektTests(unittest.TestCase):
    def effekt(self, afgrode, udlaeg, vk=EFTERAFGROEDE, fdato="20/8", dagsbasis=False, majs="29/9"):
        return bridge_v2._efterafgroede_effekt(afgrode, udlaeg, vk, fdato, dagsbasis, majs)

    def test_efterafgroede_in_majs_follows_the_harvest_date_of_the_majs_only(self) -> None:
        for majs_kode in (5, 19, 216, 218, 423, 425):
            effekt = self.effekt(majs_kode, 968, fdato="7/9", dagsbasis=True, majs="15/9")
            self.assertEqual(
                (effekt["EEA"], effekt["Fdato"], effekt["precision_dagsbasis"]),
                (0.28, 1.0, False),
            )
            self.assertEqual(effekt["majs_hoestdato"], "15/9")
            self.assertTrue(effekt["efterafgroede_som_udlaeg"])
        self.assertEqual(self.effekt(216, 968)["EEA"], 0.19)
        self.assertEqual(self.effekt(216, 953, majs="12/10")["EEA"], 0.10)
        self.assertEqual(self.effekt(5, 968, majs="13/10")["EEA"], 0.0)

    def test_efterafgroede_in_its_own_right_keeps_the_date_and_the_daily_curve(self) -> None:
        for udlaeg in (968, 950, 951, 952):
            effekt = self.effekt(1, udlaeg, fdato="3/9", dagsbasis=True)
            self.assertEqual(
                (effekt["EEA"], effekt["Fdato"], effekt["precision_dagsbasis"]),
                (0.45, "3/9", True),
            )
            self.assertIsNone(effekt["majs_hoestdato"])
            self.assertFalse(effekt["efterafgroede_som_udlaeg"])

    def test_udlaeg_reads_the_date_as_harvest_date_and_never_uses_the_daily_curve(self) -> None:
        for udlaeg in (953, 954, 970):
            effekt = self.effekt(1, udlaeg, fdato="3/9", dagsbasis=True)
            self.assertEqual(
                (effekt["EEA"], effekt["Fdato"], effekt["precision_dagsbasis"]),
                (0.45, "3/9", False),
            )
            self.assertTrue(effekt["efterafgroede_som_udlaeg"])
            self.assertIsNone(effekt["majs_hoestdato"])

    def test_without_efterafgroede_the_effect_is_zero(self) -> None:
        effekt = self.effekt(1, 921, vk=INTET_VIRKEMIDDEL, dagsbasis=True)
        self.assertEqual(effekt["EEA"], 0.0)
        self.assertTrue(effekt["precision_dagsbasis"])
        self.assertIsNone(effekt["majs_hoestdato"])
        effekt = self.effekt(216, None, vk=INTET_VIRKEMIDDEL, majs="15/9")
        self.assertEqual((effekt["EEA"], effekt["majs_hoestdato"]), (0.0, None))


if __name__ == "__main__":
    unittest.main()
