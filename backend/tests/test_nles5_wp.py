import csv
import unittest
from pathlib import Path
from unittest.mock import patch

from app.services.nles5 import bridge_v2
from app.services.nles5.bridge_v2 import _er_vaarsaaet, _resolve_wp

# A slice of the afgrøde table's WP column (11 is its placeholder).
_TABLE_WP = {
    1: 11,     # Vårbyg
    11: 1,     # Vinterhvede
    22: 8,     # Vinterraps
    35: 1,     # Bælgsæd, flerårig blanding: WP1 and WP9 in tabel 9, but M13
    160: 11,   # Sukkerroer til fabrik
    216: 11,   # Majshelsæd
    151: 11,   # Kartofler, stivelses-
    252: 3,    # Permanent græs, normalt udbytte
    263: 3,    # Græs uden kløvergræs (omdrift)
    270: 3,    # Græs til udegrise, omdrift: in tabel 9's WP10 column only
    316: 5,    # 20-årig udtagning med fastholdelse: WP5 and WP10 in tabel 9
    310: 5,    # Brak, slåning
    101: 5,    # Rajgræsfrø
    120: 4,    # Kløverfrø: frøgræs in SGAV's ekstrakolonne 3, WP4 in tabel 9
    125: 6,    # Bederoefrø
    180: 8,    # Gul sennep: WP8 in table 10, but spring-sown
    583: 2,    # Juletræer og pyntegrønt, permanent
    591: 3,    # Lavskov, permanent
    921: 5,    # Bar jord
    950: 4,    # Efterafgrøde, olieræddike
    968: 4,    # Efterafgrøder, pligtige
    965: 11,   # Kløvergræs udlæg, placeholder
    497: 7,    # Planteskolekulturer, vedplanter
    1011: 11,  # Vinterhvede in a table without WP values
    1022: 11,  # Vinterraps in a table without WP values
    1101: 5,   # Frøgræs that would be M1
}

# M is only set where a test relies on it.
_TABLE_M = {
    1: 2, 11: 1, 22: 9, 35: 13, 216: 8, 252: 4, 263: 4, 270: 4, 316: 6, 310: 6,
    101: 5, 120: 13, 180: 13, 583: 5, 591: 4, 1011: 1, 1022: 9, 1101: 1,
}
_TABLE_BRAK = {310, 316}
_TABLE_PERMANENT = {583, 591}


def _params(code):
    if code not in _TABLE_WP:
        return {}
    return {
        "WP": _TABLE_WP[code],
        "M": _TABLE_M.get(code),
        "brak": code in _TABLE_BRAK,
        "permanent": code in _TABLE_PERMANENT,
    }


def resolve(prev, this, prev_udlaeg=None):
    return _resolve_wp(this, _params(this), prev, _params(prev), prev_udlaeg)


@patch("app.services.nles5.bridge_v2.afgroede_normer.lookup_crop_params", _params)
class ResolveWpTests(unittest.TestCase):
    def test_sekundaer_afgroede_uses_its_table_wp(self) -> None:
        self.assertEqual(resolve(1, 11, prev_udlaeg=968), 4)

    def test_sekundaer_afgroede_without_table_wp_uses_udlaeg_mapping(self) -> None:
        self.assertEqual(resolve(1, 1, prev_udlaeg=965), 3)
        self.assertEqual(resolve(1, 1, prev_udlaeg=2000), 5)

    def test_tidlig_saaning_marker_falls_through_to_the_afgroeder(self) -> None:
        self.assertEqual(resolve(1, 1, prev_udlaeg=9683), 2)
        self.assertEqual(resolve(1, 11, prev_udlaeg=9683), 1)

    def test_mellemafgroede_leaves_wp_to_the_efteraarssaaet_afgroede(self) -> None:
        self.assertEqual(resolve(1, 11, prev_udlaeg=9682), 1)
        self.assertEqual(resolve(1, 22, prev_udlaeg=9682), 8)

    def test_autumn_sown_current_afgroede_occupies_the_winter(self) -> None:
        self.assertEqual(resolve(1, 11), 1)
        self.assertEqual(resolve(1, 22), 8)

    def test_autumn_sown_m_decides_only_without_a_table_wp(self) -> None:
        self.assertEqual(resolve(1, 1011), 1)
        self.assertEqual(resolve(1, 1022), 8)
        self.assertEqual(resolve(1, 1101), 2)

    def test_spring_sown_m_overrules_a_table_wp1_or_wp8(self) -> None:
        self.assertEqual(resolve(1, 180), 2)

    def test_overwintering_forfrugt_uses_its_own_wp(self) -> None:
        self.assertEqual(resolve(591, 1), 3)
        self.assertEqual(resolve(101, 1), 5)
        self.assertEqual(resolve(125, 1), 6)

    def test_bare_winter_after_majs_or_kartofler_is_wp7(self) -> None:
        self.assertEqual(resolve(216, 1), 7)
        self.assertEqual(resolve(151, 1), 7)

    def test_bare_winter_after_a_wp7_forfrugt_is_wp7(self) -> None:
        self.assertEqual(resolve(497, 1), 7)

    def test_other_bare_winters_are_wp2(self) -> None:
        self.assertEqual(resolve(1, 1), 2)
        self.assertEqual(resolve(11, 1), 2)
        self.assertEqual(resolve(160, 1), 2)

    def test_unknown_forfrugt_is_left_to_the_fixed_value(self) -> None:
        self.assertEqual(resolve(None, 1), 11)

    # Bilag 2, tabel 9's WP9 column (BEK 1231 af 03/12/2026).
    def test_vintersaed_after_graes_or_froegraes_is_wp9(self) -> None:
        self.assertEqual(resolve(263, 11), 9)
        self.assertEqual(resolve(252, 11), 9)
        self.assertEqual(resolve(101, 11), 9)
        self.assertEqual(resolve(263, 35), 9)

    def test_brak_before_vintersaed_does_not_give_wp9(self) -> None:
        self.assertEqual(resolve(310, 11), 1)

    def test_vinterraps_after_graes_keeps_wp8(self) -> None:
        self.assertEqual(resolve(263, 22), 8)

    def test_wp9_beats_the_forfrugts_sekundaer_afgroede(self) -> None:
        self.assertEqual(resolve(263, 11, prev_udlaeg=921), 9)
        self.assertEqual(resolve(263, 11, prev_udlaeg=968), 9)
        self.assertEqual(resolve(101, 11, prev_udlaeg=9684), 9)

    # Bilag 2, tabel 9's WP10 column.
    def test_vaarsaaet_afgroede_after_graes_is_wp10(self) -> None:
        self.assertEqual(resolve(263, 1), 10)
        self.assertEqual(resolve(252, 216), 10)
        self.assertEqual(resolve(263, 180), 10)
        self.assertEqual(resolve(270, 1), 10)
        self.assertEqual(resolve(316, 1), 10)

    def test_graes_that_continues_keeps_wp3(self) -> None:
        self.assertEqual(resolve(263, 263), 3)
        self.assertEqual(resolve(263, 310), 3)
        self.assertEqual(resolve(263, 101), 3)
        self.assertEqual(resolve(263, 583), 3)

    def test_froegraes_before_a_vaarsaaet_afgroede_keeps_wp5(self) -> None:
        self.assertEqual(resolve(101, 1), 5)
        self.assertEqual(resolve(101, 1, prev_udlaeg=921), 5)

    def test_kloeverfroe_and_lucernefroe_are_froegraes(self) -> None:
        self.assertEqual(
            bridge_v2._FROEGRAES_KODER, frozenset({*range(101, 119), 120, 126, 127}),
        )
        # Before vintersæd they give WP9 like the other frøgræs ...
        self.assertEqual(resolve(120, 11), 9)
        # ... and after græs they are not a vårsået afgrøde: WP3, not WP10.
        self.assertEqual(resolve(263, 120), 3)

    def test_sekundaer_afgroede_on_graes_beats_wp10(self) -> None:
        self.assertEqual(resolve(263, 1, prev_udlaeg=921), 5)
        self.assertEqual(resolve(263, 1, prev_udlaeg=950), 4)


_MASTER = (
    Path(__file__).resolve().parents[1]
    / "database" / "data" / "raw" / "ANGJ-data" / "Afgroedetabel2027_master.csv"
)

# Vårsåede hovedafgrøder whose "Normal såmåned" in the master sheet is not a
# spring month: established as udlæg or also used as efterafgrøde.
_VAARSAAET_UDEN_FORAARSMAANED = {162, 180}


@unittest.skipUnless(_MASTER.exists(), "the master sheet is not in this checkout")
class MasterSheetWpTests(unittest.TestCase):
    """The master sheet mirrors tabel 9's columns and the såmåned confirms the split."""

    @classmethod
    def setUpClass(cls) -> None:
        with _MASTER.open(encoding="utf-8-sig", newline="") as f:
            cls.rows = {int(r["AfgroedeKode"]): r for r in csv.DictReader(f)}

    def test_wp9_and_wp10_columns_match_the_code_lists(self) -> None:
        wp9 = {c for c, r in self.rows.items() if r["nuar_wp_undtagelse_vintersaed"].strip() == "9"}
        wp10 = {c for c, r in self.rows.items() if r["nuar_wp_undtagelse_graes"].strip() == "10"}
        self.assertEqual(wp9, set(bridge_v2._WP9_VINTERSAED_KODER))
        self.assertEqual(wp10, set(bridge_v2._WP10_GRAES_KODER))

    def test_vaarsaaede_hovedafgroeder_have_a_spring_saamaaned(self) -> None:
        def params(r):
            return {
                "M": int(r["nuar_m"]) if r["nuar_m"].strip() else None,
                "brak": r["brak"].strip() not in ("", "0"),
                "permanent": r["er_permanent_afgroede"].strip() == "Ja",
            }

        vaarsaaet = {
            c for c, r in self.rows.items()
            if c < 900 and r["Hovedafgrøde"].strip() == "1"
            and c not in bridge_v2._WP9_VINTERSAED_KODER
            and not (r["nuar_wp"].strip() in ("1", "8") and r["nuar_m"].strip() in ("1", "9"))
            and _er_vaarsaaet(c, params(r))
        }
        self.assertEqual(len(vaarsaaet), 117)
        off_season = {
            c for c in vaarsaaet
            if int(self.rows[c]["Normal såmåned"] or 0) not in range(2, 8)
        }
        self.assertEqual(off_season, _VAARSAAET_UDEN_FORAARSMAANED)
