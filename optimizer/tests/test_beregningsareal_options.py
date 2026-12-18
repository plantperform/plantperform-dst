"""What the solver gets for a mark is calculated on the mark's beregningsareal."""

import unittest
from unittest.mock import patch

from app.domain.field import FieldRecord
from app.domain.optimization import NUM_YEARS
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationYear,
)
from app.domain.simulation import GodningSettings
from optimizer.orchestrator import (
    _build_options,
    _expand_yearly_options,
    _locked_field_contribution,
    yearly_field_contribution,
)

BARLEY = 1
DB_KR_HA = 1000.0
# 10 ha with 2 ha fradragsareal.
BEREGNINGSAREAL_HA = 8
# Udvaskning of the two years, and what is left of it after 25 % retention.
LEACHING = (10.0, 20.0)
UDLEDNING = (7.5, 15.0)


def _candidate(leaching: tuple[float, ...]) -> RotationCandidateEvaluation:
    return RotationCandidateEvaluation(
        ref=RotationCandidateRef(saedskiftevariant="1", variant="1", n_norm_pct="100"),
        active_len=len(leaching),
        years=[
            RotationCandidateYearResult(
                year=RotationYear(afgrode_kode=BARLEY, afgrode_navn="Vårbyg"),
                leaching_kg_n_ha=value,
                leaching_detail={},
                db_kr_ha=DB_KR_HA,
                db_detail={},
            )
            for value in (leaching * NUM_YEARS)[:NUM_YEARS]
        ],
        avg_leaching_kg_n_ha=sum(leaching) / len(leaching),
        avg_db_kr_ha=DB_KR_HA,
        avg_fen=0,
    )


def _field(candidate: RotationCandidateEvaluation) -> FieldRecord:
    return FieldRecord(
        id="a",
        farm_id="farm",
        name="55-0",
        area_ha=10,
        fradragsareal_ha=2,
        retention=25,
        kvotegivende=True,
        rotation_id=candidate.ref.to_id(),
        db2=0,
        n_load=0,
        leaching=0,
    )


class BeregningsarealOptionTests(unittest.TestCase):
    def assert_close(self, actual, expected) -> None:
        self.assertEqual(len(actual), len(expected))
        for left, right in zip(actual, expected, strict=True):
            self.assertAlmostEqual(left, right)

    def test_an_average_option_is_the_cycle_on_the_beregningsareal(self) -> None:
        candidate = _candidate(LEACHING)
        (option,) = _build_options(_field(candidate), [candidate])
        self.assertEqual(option.db2, DB_KR_HA * BEREGNINGSAREAL_HA)
        self.assertAlmostEqual(option.leaching, sum(LEACHING) / 2 * BEREGNINGSAREAL_HA)
        self.assertAlmostEqual(option.n_load, sum(UDLEDNING) / 2 * BEREGNINGSAREAL_HA)

    def test_a_yearly_option_is_each_year_on_the_beregningsareal(self) -> None:
        candidate = _candidate(LEACHING[:1])
        with patch(
            "optimizer.orchestrator.saedskifte_library.get_raw_rotation",
            return_value=((BARLEY, None, None),) * NUM_YEARS,
        ):
            (option,) = _expand_yearly_options(
                _field(candidate),
                [candidate],
                jbnr=1,
                godning=GodningSettings(),
                fdato="20/8",
                precision_dagsbasis=False,
                majs_hoestdato="29/9",
                praecisionsjordbrug=False,
                tidlig_saaning=True,
                mellemafgrode=True,
            )
        self.assert_close(option.n_load_by_year, (UDLEDNING[0] * BEREGNINGSAREAL_HA,) * NUM_YEARS)
        self.assert_close(option.leaching_by_year, (LEACHING[0] * BEREGNINGSAREAL_HA,) * NUM_YEARS)
        self.assertEqual(option.db2_by_year, (DB_KR_HA * BEREGNINGSAREAL_HA,) * NUM_YEARS)

    def test_a_locked_mark_counts_with_its_beregningsareal(self) -> None:
        candidate = _candidate(LEACHING)
        field = _field(candidate)
        self.assertEqual(_locked_field_contribution(field, candidate).area_ha, BEREGNINGSAREAL_HA)
        yearly = yearly_field_contribution(field, candidate)
        self.assertEqual(yearly.area_ha, BEREGNINGSAREAL_HA)
        self.assert_close(
            yearly.n_load_by_year,
            tuple(value * BEREGNINGSAREAL_HA for value in UDLEDNING) * (NUM_YEARS // 2),
        )
        self.assertEqual(yearly.db2_by_year, (DB_KR_HA * BEREGNINGSAREAL_HA,) * NUM_YEARS)


if __name__ == "__main__":
    unittest.main()
