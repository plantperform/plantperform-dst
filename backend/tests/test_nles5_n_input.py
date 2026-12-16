"""The β coefficients of the N input function against BEK 1231/2026, bilag 2, tabel 12."""

import inspect
import unittest

from app.services.nles5.engine import N_func

# Parameter name -> value in use. All are as printed in tabel 12 except:
# beta_udb and beta_f0, which tabel 12 and SGAV's Parametre og konstanter
# sheet swap relative to the NLES5 report's table 3.2 (0,016314 and 0,038245
# there); the report's values are used (decided 2026-12-16, asked at SGAV).
# beta_f1: tabel 12 prints 0,025499 for (F1+F2)/2, the sheet has 0,0265 and
# the report 0,026499 (the same estimate and SE as beta_m1_M), so the
# sheet's value is kept until SGAV has answered. The G1+G2 row is labelled
# βm1 in tabel 12 but carries 0,0265, the sheet's B_g1.
COEFFICIENTS = {
    "beta_t": 0.456793,
    "beta_CS": 0.04957,
    "beta_CA": 0.157044,
    "beta_udb": 0.038245,
    "beta_m1_M": 0.026499,
    "beta_f0": 0.016314,
    "beta_f1": 0.0265,
    "beta_g0": 0.014099,
    "beta_g1": 0.0265,
    "theta_2": 1.205144,
}

ZERO_INPUTS = dict(
    NT=0, MNCS=0, MNCA=0, MNudb=0, M1=0, M2=0, F0=0, F1=0, F2=0, G0=0, G1=0, G2=0
)


class NInputCoefficientTests(unittest.TestCase):
    def test_defaults_are_the_agreed_coefficients(self) -> None:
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

    def test_forfrugt_n_fixation_keeps_the_sheet_beta_f1_pending_sgav(self) -> None:
        # (F1+F2)/2 × βf1: the sheet's 0,0265, not tabel 12's 0,025499.
        n = N_func(**{**ZERO_INPUTS, "F1": 159.0, "F2": 254.0}, WC=1)
        self.assertAlmostEqual(n, 0.0265 * (159.0 + 254.0) / 2, places=9)
        self.assertNotAlmostEqual(n, 0.025499 * (159.0 + 254.0) / 2, places=6)

    def test_organic_n_history_keeps_its_own_beta_g1(self) -> None:
        n = N_func(**{**ZERO_INPUTS, "G1": 100.0, "G2": 100.0}, WC=1)
        self.assertAlmostEqual(n, 0.0265 * 100.0, places=9)
        self.assertNotAlmostEqual(n, 0.026499 * 100.0, places=6)

    def test_wc2_scales_the_whole_n_term_by_theta_2(self) -> None:
        n_wc1 = N_func(**{**ZERO_INPUTS, "F1": 200.0, "MNCS": 120.0}, WC=1)
        n_wc2 = N_func(**{**ZERO_INPUTS, "F1": 200.0, "MNCS": 120.0}, WC=2)
        self.assertAlmostEqual(n_wc2, n_wc1 * 1.205144, places=9)
