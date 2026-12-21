"""The crop list's fixed W: the vinterdækkekategori an afgrøde keeps whatever follows it."""

import unittest
from unittest.mock import patch

from app.services.rotations import afgroede_normer, choices

VAARBYG = 1
KARTOFLER = 149
MAJSHELSAED = 216
KLOEVERGRAES = 260
BRAK = 310


class FixedWinterCoverTests(unittest.TestCase):
    def test_the_crop_list_gives_the_w_an_afgrode_keeps_whatever_follows(self) -> None:
        names = {
            VAARBYG: "Vårbyg",
            MAJSHELSAED: "Majshelsæd",
            KARTOFLER: "Kartofler",
            KLOEVERGRAES: "Kløvergræs",
            BRAK: "Brak",
        }
        params = {
            # No table W: the vinterdække after the afgrøde decides.
            VAARBYG: {"er_hovedafgrode": True},
            MAJSHELSAED: {"er_hovedafgrode": True, "W": 3},
            KARTOFLER: {"er_hovedafgrode": True, "W": 3},
            # Græs is ploughed to W8 and goes to W7 before vintersæd.
            KLOEVERGRAES: {"er_hovedafgrode": True, "W": 6, "W_omploejning": 8},
            # Brak has no W ved ompløjning but goes to W7 before vintersæd too.
            BRAK: {"er_hovedafgrode": True, "W": 4},
        }
        with (
            patch.object(afgroede_normer, "crop_names_from_normer", return_value=names),
            patch.object(afgroede_normer, "lookup_crop_params", side_effect=params.get),
        ):
            options = choices.list_afgrode_koder()
        fixed = {option.code: option.fast_w for option in options}
        self.assertEqual(
            fixed,
            {VAARBYG: None, MAJSHELSAED: 3, KARTOFLER: 3, KLOEVERGRAES: None, BRAK: None},
        )

    def test_the_fixed_w_is_sent_as_fastw_and_defaults_to_none(self) -> None:
        majs = choices.AfgrodeKodeOption(code=MAJSHELSAED, navn="Majshelsæd", fast_w=3)
        self.assertEqual(majs.model_dump(by_alias=True)["fastW"], 3)
        udlaeg = choices.AfgrodeKodeOption(code=968, navn="Efterafgrøder")
        self.assertIsNone(udlaeg.model_dump(by_alias=True)["fastW"])


if __name__ == "__main__":
    unittest.main()
