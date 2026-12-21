"""Min. and maks. tonnes of husdyrgødning on the whole farm."""

import os
import unittest
from types import SimpleNamespace
from unittest.mock import patch

os.environ.setdefault(
    "DATABASE_URL",
    "postgresql+psycopg://dst2:dst2@localhost:5432/dst2",
)

from app.domain.optimization import NUM_YEARS
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationYear,
    SimulationFieldCandidates,
)
from app.domain.simulation import (
    GodningSettings,
    OptimizationConstraints,
    Simulation,
    active_husdyrgodning_ton_limits,
)
from optimizer import orchestrator, preparation
from optimizer.engine import solve
from optimizer.models import (
    ConstraintsInput,
    FieldInput,
    FixedFieldContribution,
    FixedYearlyFieldContribution,
    OptimizationInput,
    RotationOption,
    YearlyConstraintsInput,
    YearlyFieldInput,
    YearlyOptimizationInput,
    YearlyRotationOption,
)
from optimizer.yearly_engine import solve_yearly

ZEROS = (0.0,) * NUM_YEARS
ALTERNATING = (400.0, 0.0) * (NUM_YEARS // 2)
SHIFTED = (0.0, 400.0) * (NUM_YEARS // 2)
STEADY = (150.0,) * NUM_YEARS


def _yearly(options, *, min_ton=None, max_ton=None, locked=()):
    """Solve one mark; options are (key, db2, tonnes per year)."""
    return solve_yearly(
        YearlyOptimizationInput(
            fields=(
                YearlyFieldInput(
                    id="a",
                    area_ha=10,
                    kystvand_id=None,
                    options=tuple(
                        YearlyRotationOption(
                            key=key,
                            id=key,
                            candidate=None,
                            years=(),
                            db2_by_year=(db2,) * NUM_YEARS,
                            n_load_by_year=ZEROS,
                            leaching_by_year=ZEROS,
                            fen=0,
                            fen_by_year=ZEROS,
                            husdyrgodning_ton_by_year=ton,
                        )
                        for key, db2, ton in options
                    ),
                ),
            ),
            fixed_fields=tuple(
                FixedYearlyFieldContribution(
                    kystvand_id=None,
                    db2_by_year=ZEROS,
                    n_load_by_year=ZEROS,
                    leaching_by_year=ZEROS,
                    fen=0,
                    fen_by_year=ZEROS,
                    husdyrgodning_ton_by_year=ton,
                )
                for ton in locked
            ),
            constraints=YearlyConstraintsInput(
                max_n_load_by_kystvandopland_and_year={},
                db2_swing_pct=None,
                min_fen=None,
                max_fen=None,
                min_husdyrgodning_ton=min_ton,
                max_husdyrgodning_ton=max_ton,
            ),
            time_limit_seconds=5,
        )
    )


def _period(options, *, min_ton=None, max_ton=None, locked=()):
    """Solve one mark on the period average; options are (key, db2, tonnes a year)."""
    return solve(
        OptimizationInput(
            fields=(
                FieldInput(
                    id="a",
                    area_ha=10,
                    kystvand_id=None,
                    options=tuple(
                        RotationOption(
                            key=key,
                            id=key,
                            years=(),
                            db2=db2,
                            n_load=0,
                            leaching=0,
                            fen=0,
                            husdyrgodning_ton=ton,
                        )
                        for key, db2, ton in options
                    ),
                ),
            ),
            fixed_fields=tuple(
                FixedFieldContribution(
                    kystvand_id=None,
                    db2=0,
                    n_load=0,
                    leaching=0,
                    fen=0,
                    husdyrgodning_ton=ton,
                )
                for ton in locked
            ),
            constraints=ConstraintsInput(
                max_n_load_by_kystvandopland={},
                min_fen=None,
                max_fen=None,
                min_husdyrgodning_ton=min_ton,
                max_husdyrgodning_ton=max_ton,
            ),
            time_limit_seconds=5,
        )
    )


def _chosen(output):
    return output.assignments[0].rotation_id


class YearlyTonLimitTests(unittest.TestCase):
    def setUp(self) -> None:
        # "alternating" earns more and averages 200 tonnes, but swings between
        # 400 and none; "steady" spreads 150 tonnes every year.
        self.options = (("alternating", 100, ALTERNATING), ("steady", 50, STEADY))

    def test_without_limits_the_higher_db2_option_wins(self) -> None:
        self.assertEqual(_chosen(_yearly(self.options)), "alternating")

    def test_maximum_must_hold_in_every_year_not_only_on_average(self) -> None:
        self.assertEqual(_chosen(_yearly(self.options, max_ton=300)), "steady")

    def test_minimum_must_hold_in_every_year_not_only_on_average(self) -> None:
        self.assertEqual(_chosen(_yearly(self.options, min_ton=100)), "steady")

    def test_a_limit_no_option_meets_in_every_year_is_infeasible(self) -> None:
        self.assertEqual(_yearly(self.options, min_ton=200).status, "INFEASIBLE")
        self.assertEqual(_yearly(self.options, max_ton=100).status, "INFEASIBLE")

    def test_locked_marks_count_toward_each_year(self) -> None:
        # The locked mark fills the even years, so only the shifted start
        # keeps every year at the minimum, even though it earns less.
        options = (("start_1", 20, ALTERNATING), ("start_2", 10, SHIFTED))
        output = _yearly(options, min_ton=400, locked=(ALTERNATING,))
        self.assertEqual(_chosen(output), "start_2")


class PeriodTonLimitTests(unittest.TestCase):
    OPTIONS = (("much", 100, 400.0), ("little", 50, 150.0))

    def test_limits_hold_the_yearly_average(self) -> None:
        self.assertEqual(_chosen(_period(self.OPTIONS)), "much")
        self.assertEqual(_chosen(_period(self.OPTIONS, max_ton=300)), "little")
        self.assertEqual(_period(self.OPTIONS, min_ton=500).status, "INFEASIBLE")

    def test_locked_marks_count_toward_the_average(self) -> None:
        output = _period(self.OPTIONS, max_ton=450, locked=(100.0,))
        self.assertEqual(_chosen(output), "little")


class ShortfallMessageTests(unittest.TestCase):
    RANGES = {0: (7012.4, 10115.6), 1: (6500.0, 7972.0)}

    def test_a_maximum_below_what_a_year_needs_names_the_year_and_the_fewest_tonnes(self):
        error = orchestrator._husdyrgodning_ton_shortfall_error(None, 6900, self.RANGES)
        self.assertEqual(
            str(error),
            "Med de valgte sædskifter og N-normer kan bedriften ikke komme ned på maks. "
            "6.900 ton gylle i 2027 (mindst: 7.013 ton). Vælg flere N-norm-niveauer under "
            "100 %, flere sædskifter eller en højere maks.",
        )

    def test_a_minimum_above_what_years_reach_names_each_and_the_most_tonnes(self):
        error = orchestrator._husdyrgodning_ton_shortfall_error(10200, None, self.RANGES)
        self.assertIn(
            "nå op på min. 10.200 ton gylle i 2027 (højst: 10.115 ton) og "
            "i 2028 (højst: 7.972 ton)",
            str(error),
        )

    def test_a_missed_average_is_named_alone(self):
        ranges = {None: (7015.2, 9881.0), **self.RANGES}
        error = orchestrator._husdyrgodning_ton_shortfall_error(None, 100, ranges)
        self.assertIn(
            "maks. 100 ton gylle i gennemsnit pr. år (mindst: 7.016 ton).", str(error)
        )

    def test_a_met_average_still_lets_a_year_be_named(self):
        ranges = {None: (6000.0, 9881.0), 0: (7012.4, 10115.6)}
        error = orchestrator._husdyrgodning_ton_shortfall_error(None, 6900, ranges)
        self.assertIn("gylle i 2027 (mindst: 7.013 ton).", str(error))

    def test_limits_each_year_can_meet_by_itself_give_no_message(self):
        error = orchestrator._husdyrgodning_ton_shortfall_error(7500, 7500, self.RANGES)
        self.assertIsNone(error)

    def test_the_hint_gives_the_reachable_average(self):
        hint = orchestrator._husdyrgodning_ton_hint(None, 7100, (7015.2, 9881.9))
        self.assertIn("mellem 7.016 og 9.881 ton pr. år", hint)

    def test_no_hint_when_the_limits_leave_the_whole_average_open(self):
        self.assertEqual(orchestrator._husdyrgodning_ton_hint(7000, 9900, (7015, 9881)), "")

    def test_the_average_range_holds_one_option_per_mark_in_all_years(self):
        # Each year alone could be 0, but no option is without gylle on average.
        field = YearlyFieldInput(
            id="a",
            area_ha=1,
            kystvand_id=None,
            options=tuple(
                YearlyRotationOption(
                    key=str(index),
                    id=str(index),
                    candidate=None,
                    years=(),
                    db2_by_year=ZEROS,
                    n_load_by_year=ZEROS,
                    leaching_by_year=ZEROS,
                    fen=0,
                    fen_by_year=ZEROS,
                    husdyrgodning_ton_by_year=tons,
                )
                for index, tons in enumerate((ALTERNATING, SHIFTED))
            ),
        )
        by_year = orchestrator._husdyrgodning_ton_range_by_year([field], [])
        self.assertEqual(by_year[0], (0, 400))
        self.assertEqual(
            orchestrator._husdyrgodning_ton_average_range([field], []), (200, 200)
        )

    def test_a_years_range_counts_the_locked_marks(self):
        field = YearlyFieldInput(
            id="a",
            area_ha=1,
            kystvand_id=None,
            options=tuple(
                YearlyRotationOption(
                    key=str(ton),
                    id=str(ton),
                    candidate=None,
                    years=(),
                    db2_by_year=ZEROS,
                    n_load_by_year=ZEROS,
                    leaching_by_year=ZEROS,
                    fen=0,
                    fen_by_year=ZEROS,
                    husdyrgodning_ton_by_year=(ton,) * NUM_YEARS,
                )
                for ton in (30.0, 50.0)
            ),
        )
        locked = FixedYearlyFieldContribution(
            kystvand_id=None,
            db2_by_year=ZEROS,
            n_load_by_year=ZEROS,
            leaching_by_year=ZEROS,
            fen=0,
            fen_by_year=ZEROS,
            husdyrgodning_ton_by_year=(5.0,) * NUM_YEARS,
        )
        ranges = orchestrator._husdyrgodning_ton_range_by_year([field, field], [locked])
        self.assertEqual(ranges, {year: (65, 105) for year in range(NUM_YEARS)})
        four_years = orchestrator._husdyrgodning_ton_range_by_year([field, field], [locked], 4)
        self.assertEqual(four_years, {year: (65, 105) for year in range(4)})


def _year_result(ton_per_ha: float) -> RotationCandidateYearResult:
    return RotationCandidateYearResult(
        year=RotationYear(afgrode_kode=1, afgrode_navn="Vårbyg"),
        leaching_kg_n_ha=0,
        leaching_detail={},
        db_kr_ha=0,
        db_detail={},
        husdyrgodning_ton_pr_ha=ton_per_ha,
    )


def _candidate() -> RotationCandidateEvaluation:
    """A two-year cycle with 25 and 5 tonnes per ha."""
    return RotationCandidateEvaluation(
        ref=RotationCandidateRef(saedskiftevariant="1", variant="1", n_norm_pct="100"),
        active_len=2,
        years=[_year_result(25 if year % 2 == 0 else 5) for year in range(NUM_YEARS)],
        avg_leaching_kg_n_ha=0,
        avg_db_kr_ha=0,
        avg_fen=0,
    )


def _field(locked_to: RotationCandidateEvaluation | None = None):
    locked_id = locked_to.ref.to_id() if locked_to is not None else None
    return SimpleNamespace(
        id="a",
        imk_id=None,
        # 5 ha with 1 ha fradragsareal: the husdyrgødning is spread on the 4 ha.
        area_ha=5.0,
        beregningsareal_ha=4.0,
        retention=None,
        kystvand_id=None,
        kvotegivende=False,
        db2=0,
        n_load=0,
        leaching=0,
        fen=0,
        rotation_id=locked_id,
        allowed_rotation_ids=[locked_id] if locked_id else [],
    )


class TonnesOfAMarkTests(unittest.TestCase):
    BY_YEAR = (100.0, 20.0) * (NUM_YEARS // 2)

    def setUp(self) -> None:
        # A one-year library cycle: the stored candidate is the only start year,
        # so nothing is evaluated again from the reference tables.
        self.enterContext(
            patch(
                "optimizer.orchestrator.saedskifte_library.get_raw_rotation",
                return_value=((1, None, None),) * NUM_YEARS,
            )
        )
        self.enterContext(
            patch(
                "optimizer.orchestrator.saedskifte_library.rotation_active_len",
                return_value=1,
            )
        )

    def _expand(self, **kwargs):
        field = _field()
        return orchestrator._expand_yearly_options(
            field,
            SimulationFieldCandidates(field_id=field.id, jbnr=1, candidates=[_candidate()]),
            Simulation(
                id="sim",
                farm_id="farm",
                name="Test",
                created_at="2026-10-14",
                godning=GodningSettings(org_mineral_n=150),
                optimization_settings={"long_simulation": True},
            ),
            **kwargs,
        )

    def test_yearly_options_carry_the_tonnes_of_the_whole_mark_when_asked(self) -> None:
        (asked,) = self._expand(with_husdyrgodning_ton=True)
        self.assertEqual(asked.husdyrgodning_ton_by_year, self.BY_YEAR)
        (default,) = self._expand()
        self.assertEqual(default.husdyrgodning_ton_by_year, ())

    def test_period_options_carry_the_cycle_average_when_asked(self) -> None:
        (asked,) = orchestrator._build_options(
            _field(), [_candidate()], with_husdyrgodning_ton=True
        )
        self.assertEqual(asked.husdyrgodning_ton, 60)
        (default,) = orchestrator._build_options(_field(), [_candidate()])
        self.assertEqual(default.husdyrgodning_ton, 0)

    def test_locked_marks_carry_their_selected_candidates_tonnes_when_asked(self) -> None:
        candidate = _candidate()
        field = _field(candidate)
        period = orchestrator._locked_field_contribution(
            field, candidate, with_husdyrgodning_ton=True
        )
        self.assertEqual(period.husdyrgodning_ton, 60)
        yearly = orchestrator._locked_yearly_field_contribution(
            field, [candidate], with_husdyrgodning_ton=True
        )
        self.assertEqual(yearly.husdyrgodning_ton_by_year, self.BY_YEAR)
        default = orchestrator._locked_yearly_field_contribution(field, [candidate])
        self.assertEqual(default.husdyrgodning_ton_by_year, ())


class ActiveTonLimitTests(unittest.TestCase):
    @staticmethod
    def simulation(godning: GodningSettings, **constraints):
        return SimpleNamespace(godning=godning, constraints=OptimizationConstraints(**constraints))

    def compact(self, simulation):
        full = SimulationFieldCandidates(field_id="a", jbnr=1, candidates=[_candidate()])
        return preparation.compact_candidates(simulation, full).candidates[0]

    def test_the_compact_input_carries_tonnes_only_for_a_run_that_limits_them(self) -> None:
        limited = self.compact(
            self.simulation(GodningSettings(org_mineral_n=150), max_husdyrgodning_ton=500)
        )
        self.assertEqual(limited.husdyrgodning_ton_pr_ha_by_year, (25, 5) * (NUM_YEARS // 2))
        self.assertEqual(
            orchestrator._husdyrgodning_ton_by_year(limited, 4),
            (100, 20) * (NUM_YEARS // 2),
        )
        unlimited = self.compact(self.simulation(GodningSettings(org_mineral_n=150)))
        self.assertEqual(unlimited.husdyrgodning_ton_pr_ha_by_year, ())
        # Counting them as none would silently let a limit be broken.
        with self.assertRaises(ValueError):
            orchestrator._husdyrgodning_ton_by_year(unlimited, 4)

    def test_limits_do_not_apply_without_husdyrgodning(self) -> None:
        none_spread = self.simulation(GodningSettings(org_mineral_n=0), min_husdyrgodning_ton=100)
        self.assertEqual(active_husdyrgodning_ton_limits(none_spread), (None, None))

    def test_okologisk_spreads_husdyrgodning_whatever_the_allowed_n_is(self) -> None:
        organic = self.simulation(
            GodningSettings(driftsform="Økologisk", org_mineral_n=0),
            min_husdyrgodning_ton=100,
            max_husdyrgodning_ton=900,
        )
        self.assertEqual(active_husdyrgodning_ton_limits(organic), (100, 900))

    def test_minimum_cannot_exceed_maximum(self) -> None:
        with self.assertRaises(ValueError):
            OptimizationConstraints(min_husdyrgodning_ton=200, max_husdyrgodning_ton=100)
        with self.assertRaises(ValueError):
            OptimizationConstraints(max_husdyrgodning_ton=-1)


if __name__ == "__main__":
    unittest.main()
