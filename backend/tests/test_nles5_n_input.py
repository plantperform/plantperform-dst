"""The β coefficients of the N input function against the NLES5 report."""

import inspect
import unittest

from app.services.nles5.engine import C_func, N_func

# Parameter name -> value in use: the NLES5 report's table 3.2 (DCA rapport
# 163). BEK 1231/2026, bilag 2, tabel 12 and SGAV's Parametre og konstanter
# sheet differ in three places, and SGAV confirmed on 2026-12-17 that the
# printed values are wrong: beta_udb and beta_f0 are swapped there (0,016314
# and 0,038245), beta_f1 is printed as 0,025499 (tabel 12) and 0,0265 (sheet)
# for the report's 0,026499, and the G1+G2 row carries 0,0265 (labelled βm1 in
# tabel 12) where the report's beta_m1 = 0,026499 covers organic N of the
# previous two years as well.
COEFFICIENTS = {
    "beta_t": 0.456793,
    "beta_CS": 0.04957,
    "beta_CA": 0.157044,
    "beta_udb": 0.038245,
    "beta_m1_M": 0.026499,
    "beta_f0": 0.016314,
    "beta_f1": 0.026499,
    "beta_g0": 0.014099,
    "beta_g1": 0.026499,
    "theta_2": 1.205144,
}

ZERO_INPUTS = dict(
    NT=0, MNCS=0, MNCA=0, MNudb=0, M1=0, M2=0, F0=0, F1=0, F2=0, G0=0, G1=0, G2=0
)


class NInputCoefficientTests(unittest.TestCase):
    def test_defaults_are_the_report_coefficients(self) -> None:
        defaults = {
            name: parameter.default
            for name, parameter in inspect.signature(N_func).parameters.items()
            if parameter.default is not inspect.Parameter.empty
        }
        self.assertEqual(defaults, COEFFICIENTS)

    def test_n_fixation_of_the_crop_enters_with_the_report_beta_f0(self) -> None:
        # F0 × βf0: the report's 0,016314, not tabel 12's 0,038245 (its βudb).
        n = N_func(**{**ZERO_INPUTS, "F0": 197.0}, WC=1)
        self.assertAlmostEqual(n, 0.016314 * 197.0, places=9)
        self.assertNotAlmostEqual(n, 0.038245 * 197.0, places=6)

    def test_forfrugt_n_fixation_enters_with_the_report_beta_f1(self) -> None:
        # (F1+F2)/2 × βf1: the report's 0,026499, neither tabel 12's 0,025499
        # nor the sheet's 0,0265.
        n = N_func(**{**ZERO_INPUTS, "F1": 159.0, "F2": 254.0}, WC=1)
        self.assertAlmostEqual(n, 0.026499 * (159.0 + 254.0) / 2, places=9)
        self.assertNotAlmostEqual(n, 0.025499 * (159.0 + 254.0) / 2, places=6)
        self.assertNotAlmostEqual(n, 0.0265 * (159.0 + 254.0) / 2, places=6)

    def test_organic_n_history_enters_with_the_report_beta_m1(self) -> None:
        # (G1+G2)/2 × βg1: the report's βm1 = 0,026499, not the sheet's 0,0265.
        n = N_func(**{**ZERO_INPUTS, "G1": 100.0, "G2": 100.0}, WC=1)
        self.assertAlmostEqual(n, 0.026499 * 100.0, places=9)
        self.assertNotAlmostEqual(n, 0.0265 * 100.0, places=6)

    def test_wc2_scales_the_whole_n_term_by_theta_2(self) -> None:
        n_wc1 = N_func(**{**ZERO_INPUTS, "F1": 200.0, "MNCS": 120.0}, WC=1)
        n_wc2 = N_func(**{**ZERO_INPUTS, "F1": 200.0, "MNCS": 120.0}, WC=2)
        self.assertAlmostEqual(n_wc2, n_wc1 * 1.205144, places=9)


class CropEffectConstantTests(unittest.TestCase):
    def test_mp4_is_the_report_value(self) -> None:
        # Tabel 10 prints 1,166 and the sheet 1,16; the report's table 3.3 has 1,160.
        self.assertAlmostEqual(C_func(M=1, W=1, MP=4, WP=1), 1.160, places=9)
        self.assertNotAlmostEqual(C_func(M=1, W=1, MP=4, WP=1), 1.166, places=6)
