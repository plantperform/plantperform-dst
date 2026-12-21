"""Crop and udlæg options: the fixed W an afgrøde keeps, what an udlæg does to
a position, and when plantedækkebekendtgørelsen rules it out there."""

import unittest
from unittest.mock import patch

from app.services.rotations import afgroede_normer, choices

VAARBYG = 1
VINTERHVEDE = 11
VINTERRAPS = 22
VAARBYG_EFTERAARSSAAET = 70
RAJGRAESFROE = 101
KARTOFLER = 149
STIVELSESKARTOFLER = 151
MAJSHELSAED = 216
PERMANENT_GRAES = 252
KLOEVERGRAES = 260
BRAK = 310
HVIDKAAL = 408
SKOVREJSNING = 587

# What the rules read of the afgrødetabel: M, the table W and its W ved
# ompløjning, the W the afgrøde leaves when sown in autumn (W_efteraar) or
# after græs (W_efter_graes), its normal så- and høstmåned, and the flags.
PARAMS: dict[int, dict] = {
    VAARBYG: {
        "er_hovedafgrode": True,
        "M": 1,
        "saamaaned": 4,
        "hoestmaaned": 8,
        "mellemafgroede_mulig": True,
        "tidlig_saaning_mulig": True,
    },
    VINTERHVEDE: {
        "er_hovedafgrode": True,
        "M": 1,
        "saamaaned": 9,
        "hoestmaaned": 8,
        "W_efteraar": 1,
        "W_efter_graes": 7,
    },
    VINTERRAPS: {
        "er_hovedafgrode": True,
        "M": 3,
        "saamaaned": 8,
        "hoestmaaned": 7,
        "W_efteraar": 6,
        "W_efter_graes": 7,
    },
    VAARBYG_EFTERAARSSAAET: {"er_hovedafgrode": True, "M": 1, "saamaaned": 11, "hoestmaaned": 8},
    RAJGRAESFROE: {"er_hovedafgrode": True, "M": 5, "W": 6, "saamaaned": 4, "hoestmaaned": 7},
    KARTOFLER: {"er_hovedafgrode": True, "M": 7, "W": 6, "saamaaned": 4, "hoestmaaned": 9},
    # The afgrødetabel says July, but kartofler are lifted after the sowing deadline anyway.
    STIVELSESKARTOFLER: {"er_hovedafgrode": True, "M": 7, "W": 6, "saamaaned": 4, "hoestmaaned": 7},
    MAJSHELSAED: {"er_hovedafgrode": True, "M": 8, "W": 3, "saamaaned": 5, "hoestmaaned": 9},
    PERMANENT_GRAES: {
        "er_hovedafgrode": True,
        "M": 4,
        "W": 6,
        "W_omploejning": 8,
        "W_efteraar": 6,
        "permanent": True,
        "saamaaned": 9,
        "hoestmaaned": 10,
    },
    KLOEVERGRAES: {
        "er_hovedafgrode": True,
        "M": 4,
        "W": 6,
        "W_omploejning": 8,
        "W_efteraar": 6,
        "saamaaned": 4,
        "hoestmaaned": 10,
    },
    BRAK: {"er_hovedafgrode": True, "M": 6, "W": 4, "brak": True, "saamaaned": 4},
    HVIDKAAL: {"er_hovedafgrode": True, "M": 7, "W": 3, "saamaaned": 4, "hoestmaaned": 9},
    SKOVREJSNING: {"er_hovedafgrode": True, "M": 4, "W": 6, "permanent": True, "saamaaned": 4},
}


def _params(code: int) -> dict:
    return PARAMS.get(code, {})


def _patched_table():
    return patch.object(afgroede_normer, "lookup_crop_params", side_effect=_params)


def _vinterdaekke(w: int, fast: bool, naeste_w: int | None = None) -> choices.Vinterdaekke:
    return choices.Vinterdaekke(
        vinterdaekke_w=w, fast_vinterdaekke=fast, efteraarssaaet_naeste_w=naeste_w
    )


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


class VinterdaekkeTests(unittest.TestCase):
    """The W a position gets without an udlæg (GET /vinterdaekke)."""

    def test_the_w_follows_next_years_autumn_sown_afgrode_or_is_stub(self) -> None:
        with _patched_table():
            before_vinterhvede = choices.vinterdaekke(VAARBYG, VINTERHVEDE)
            before_vaarbyg = choices.vinterdaekke(VAARBYG, VAARBYG)
            last_year = choices.vinterdaekke(VAARBYG, None)
        self.assertEqual(
            before_vinterhvede,
            _vinterdaekke(1, False, 1),
        )
        self.assertEqual(before_vaarbyg, _vinterdaekke(5, False))
        self.assertEqual(last_year, _vinterdaekke(5, False))

    def test_a_fixed_w_stands_and_says_what_next_years_afgrode_would_have_left(self) -> None:
        with _patched_table():
            before_vinterhvede = choices.vinterdaekke(MAJSHELSAED, VINTERHVEDE)
            before_vinterraps = choices.vinterdaekke(MAJSHELSAED, VINTERRAPS)
            before_vaarbyg = choices.vinterdaekke(MAJSHELSAED, VAARBYG)
        self.assertEqual(
            before_vinterhvede,
            _vinterdaekke(3, True, 1),
        )
        self.assertEqual(
            before_vinterraps,
            _vinterdaekke(3, True, 6),
        )
        self.assertEqual(before_vaarbyg, _vinterdaekke(3, True))

    def test_the_table_w_of_graes_and_froegraes_is_not_fixed(self) -> None:
        with _patched_table():
            froegraes = choices.vinterdaekke(RAJGRAESFROE, VINTERHVEDE)
            graes = choices.vinterdaekke(KLOEVERGRAES, VAARBYG)
        # Frøgræs goes to W7 before vintersæd; græs keeps W6 only until it is ploughed.
        self.assertEqual(
            froegraes,
            _vinterdaekke(7, False, 1),
        )
        self.assertEqual(graes, _vinterdaekke(6, False))

    def test_the_fields_are_sent_in_camel_case(self) -> None:
        sent = choices.Vinterdaekke(
            vinterdaekke_w=3, fast_vinterdaekke=True, efteraarssaaet_naeste_w=1
        ).model_dump(by_alias=True)
        self.assertEqual(
            sent, {"vinterdaekkeW": 3, "fastVinterdaekke": True, "efteraarssaaetNaesteW": 1}
        )


class UdlaegOptionTests(unittest.TestCase):
    """What an udlæg does to the position it is offered for."""

    def test_the_effect_is_the_full_reduction_and_the_date_that_scales_it(self) -> None:
        self.assertEqual(choices._udlaeg_effekt(VAARBYG, 968), (45, "fdato"))
        self.assertEqual(choices._udlaeg_effekt(VAARBYG, 954), (45, "fdato"))
        self.assertEqual(choices._udlaeg_effekt(MAJSHELSAED, 954), (28, "majs_hoestdato"))
        self.assertEqual(choices._udlaeg_effekt(VAARBYG, 9682), (20, None))
        self.assertEqual(choices._udlaeg_effekt(VAARBYG, 9683), (20, None))
        self.assertEqual(choices._udlaeg_effekt(VAARBYG, 960), (None, None))
        self.assertEqual(choices._udlaeg_effekt(VAARBYG, 9680), (None, None))

    def test_each_option_says_its_w_effect_and_warning_for_the_position(self) -> None:
        names = {968: "Efterafgrøder", 960: "Græs, udlæg", 921: "Bar jord"}
        with (
            patch.object(afgroede_normer, "crop_names_from_normer", return_value=names),
            _patched_table(),
        ):
            options = choices.list_udlaeg_koder(VAARBYG, "Konventionel", VINTERHVEDE)
        consequences = {
            option.code: (
                option.vinterdaekke_w,
                option.effekt_pct,
                option.effekt_dato,
                option.advarsel,
            )
            for option in options
        }
        self.assertEqual(
            consequences,
            {
                968: (5, 45, "fdato", "efterafgroede_foer_efteraarssaaet"),
                960: (4, None, None, "udlaeg_foer_efteraarssaaet"),
                2000: (4, None, None, "udlaeg_foer_efteraarssaaet"),
                9682: (1, 20, None, None),
                9683: (1, 20, None, None),
                9684: (1, 20, None, "kun_efter_froegraes"),
                9680: (1, None, None, "kun_efter_froegraes"),
            },
        )

    def test_the_consequences_are_sent_in_camel_case(self) -> None:
        with _patched_table():
            option = choices._with_consequence(
                choices.UdlaegOption(code=968, navn="Efterafgrøder"), VAARBYG, VINTERHVEDE
            )
        sent = option.model_dump(by_alias=True)
        self.assertEqual(sent["vinterdaekkeW"], 5)
        self.assertEqual(sent["effektPct"], 45)
        self.assertEqual(sent["effektDato"], "fdato")
        self.assertEqual(sent["advarsel"], "efterafgroede_foer_efteraarssaaet")

    def test_without_a_hovedafgrode_the_options_say_nothing(self) -> None:
        with (
            patch.object(
                afgroede_normer, "crop_names_from_normer", return_value={968: "Efterafgrøder"}
            ),
            _patched_table(),
        ):
            (option,) = [o for o in choices.list_udlaeg_koder() if o.code == 968]
        self.assertEqual(
            (option.vinterdaekke_w, option.effekt_pct, option.effekt_dato, option.advarsel),
            (None, None, None, None),
        )


class UdlaegAdvarselTests(unittest.TestCase):
    """When an udlæg cannot be chosen on a position, by plantedækkebekendtgørelsen."""

    def assert_warnings(self, cases: dict[tuple[int, int, int | None], str | None]) -> None:
        with _patched_table():
            for (afgrode, udlaeg, naeste), expected in cases.items():
                with self.subTest(afgrode=afgrode, udlaeg=udlaeg, naeste=naeste):
                    self.assertEqual(choices._udlaeg_advarsel(afgrode, udlaeg, naeste), expected)

    def test_an_efterafgrode_must_be_followed_by_a_spring_sown_afgrode(self) -> None:
        self.assert_warnings(
            {
                (VAARBYG, 968, VINTERHVEDE): "efterafgroede_foer_efteraarssaaet",
                (VAARBYG, 968, VINTERRAPS): "efterafgroede_foer_efteraarssaaet",
                (VAARBYG, 968, VAARBYG_EFTERAARSSAAET): "efterafgroede_foer_efteraarssaaet",
                (VAARBYG, 968, PERMANENT_GRAES): "efterafgroede_foer_efteraarssaaet",
                (VAARBYG, 968, RAJGRAESFROE): "efterafgroede_foer_froegraes",
                (MAJSHELSAED, 954, VINTERHVEDE): "majsudlaeg_foer_efteraarssaaet",
                (MAJSHELSAED, 954, RAJGRAESFROE): "efterafgroede_foer_froegraes",
                # A forårssået afgrøde, græs i omdrift or nothing at all may follow.
                (VAARBYG, 968, VAARBYG): None,
                (VAARBYG, 968, KLOEVERGRAES): None,
                (MAJSHELSAED, 954, VAARBYG): None,
                (VAARBYG, 968, None): None,
            }
        )

    def test_a_graesudlaeg_is_ploughed_before_vintersaed_and_vinterraps(self) -> None:
        self.assert_warnings(
            {
                (VAARBYG, 960, VINTERHVEDE): "udlaeg_foer_efteraarssaaet",
                (VAARBYG, 2000, VINTERRAPS): "udlaeg_foer_efteraarssaaet",
                # Not before an afgrøde sown after 20 October, nor the græs it establishes.
                (VAARBYG, 960, VAARBYG_EFTERAARSSAAET): None,
                (VAARBYG, 960, PERMANENT_GRAES): None,
                (VAARBYG, 960, KLOEVERGRAES): None,
            }
        )

    def test_nothing_is_established_in_graes_froegraes_brak_or_a_permanent_afgrode(self) -> None:
        self.assert_warnings(
            {
                (KLOEVERGRAES, 968, VAARBYG): "udlaeg_i_graes",
                (KLOEVERGRAES, 960, VAARBYG): "udlaeg_i_graes",
                (RAJGRAESFROE, 960, VAARBYG): "udlaeg_i_froegraes",
                (BRAK, 968, VAARBYG): "udlaeg_i_brak",
                (SKOVREJSNING, 968, VAARBYG): "udlaeg_i_permanent_afgroede",
                (PERMANENT_GRAES, 968, VAARBYG): "udlaeg_i_permanent_afgroede",
                # Frøgræs is harvested in July, so an efterafgrøde can be sown after it.
                (RAJGRAESFROE, 968, VAARBYG): None,
            }
        )

    def test_an_efterafgrode_is_not_sown_after_a_late_harvest_or_after_kartofler(self) -> None:
        self.assert_warnings(
            {
                (KARTOFLER, 968, VAARBYG): "efterafgroede_efter_sen_hoest",
                (STIVELSESKARTOFLER, 968, VAARBYG): "efterafgroede_efter_sen_hoest",
                (HVIDKAAL, 951, VAARBYG): "efterafgroede_efter_sen_hoest",
                # Sown as udlæg in the majs, which comes off late too.
                (MAJSHELSAED, 954, VAARBYG): None,
            }
        )

    def test_no_udlaeg_is_established_in_a_raekke_or_specialafgrode(self) -> None:
        self.assert_warnings(
            {
                (KARTOFLER, 960, VAARBYG): "udlaeg_i_raekkeafgroede",
                (KARTOFLER, 970, VAARBYG): "udlaeg_i_raekkeafgroede",
                (STIVELSESKARTOFLER, 954, VAARBYG): "udlaeg_i_raekkeafgroede",
                (HVIDKAAL, 2000, VAARBYG): "udlaeg_i_raekkeafgroede",
                # Majs is M8 too, but takes an udlæg; korn takes any.
                (MAJSHELSAED, 960, VAARBYG): None,
                (VAARBYG, 960, VAARBYG): None,
            }
        )

    def test_the_froegraes_markers_need_froegraes_and_the_rest_warn_of_nothing(self) -> None:
        self.assert_warnings(
            {
                (VAARBYG, 9680, VINTERHVEDE): "kun_efter_froegraes",
                (VAARBYG, 9684, VINTERHVEDE): "kun_efter_froegraes",
                (RAJGRAESFROE, 9680, VINTERHVEDE): None,
                (RAJGRAESFROE, 9684, VINTERHVEDE): None,
                (VAARBYG, 9682, VINTERHVEDE): None,
                (VAARBYG, 9683, VINTERHVEDE): None,
                (VAARBYG, 921, VINTERHVEDE): None,
            }
        )


if __name__ == "__main__":
    unittest.main()
