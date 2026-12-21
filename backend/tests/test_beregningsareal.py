"""A mark's beregningsareal: the markareal without its fradragsareal."""

import unittest

from app.domain.field import FieldRecord, beregningsareal_ha


def _field(**values) -> FieldRecord:
    return FieldRecord(
        id="field", farm_id="farm", name="55-0", db2=0, n_load=0, leaching=0, **values
    )


class BeregningsarealTests(unittest.TestCase):
    def test_the_fradragsareal_is_left_out_of_the_area(self) -> None:
        self.assertEqual(beregningsareal_ha(12.5, 0.25), 12.25)
        self.assertEqual(_field(area_ha=12.5, fradragsareal_ha=0.25).beregningsareal_ha, 12.25)

    def test_a_mark_stored_without_a_fradragsareal_counts_with_its_whole_area(self) -> None:
        self.assertEqual(beregningsareal_ha(5, None), 5)
        self.assertEqual(_field(area_ha=5).beregningsareal_ha, 5)

    def test_a_fradragsareal_larger_than_the_mark_leaves_no_area(self) -> None:
        self.assertEqual(beregningsareal_ha(0.2, 0.5), 0)


if __name__ == "__main__":
    unittest.main()
