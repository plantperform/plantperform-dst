import time
import unittest
from dataclasses import replace
from types import SimpleNamespace
from unittest.mock import patch

from ortools.sat.python import cp_model

from app.data.optimizer_inputs import optimizer_input, parse_optimizer_input
from app.domain.optimization import NUM_YEARS, OptimizationInfeasibleError, QuotaTradeSetting
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationYear,
    SimulationFieldCandidates,
)
from app.domain.simulation import CropAreaLimit, GodningSettings
from optimizer.feed_allocation import fractional_feed_hint
from optimizer.models import (
    FixedYearlyFieldContribution,
    YearlyConstraintsInput,
    YearlyFieldInput,
    YearlyOptimizationInput,
    YearlyRotationOption,
)
from optimizer.orchestrator import (
    YearlyInputBuild,
    _expand_yearly_options,
    _locked_yearly_field_contribution,
    run_yearly_optimization,
)
from optimizer.search import OptimizationUnknownError, search
from optimizer.stop import OptimizationStopped
from optimizer.yearly_engine import solve_yearly

GRASS, BARLEY = 252, 1
GRASS_FE_HA, BARLEY_HKG_HA = 6000.0, 60.0


def _year_result(code: int) -> RotationCandidateYearResult:
    db_detail = (
        {"udbytte": GRASS_FE_HA, "udbytteenhed": "FE/ha"}
        if code == GRASS
        else {"udbytte": BARLEY_HKG_HA, "udbytteenhed": "hkg/ha"}
    )
    return RotationCandidateYearResult(
        year=RotationYear(afgrode_kode=code, afgrode_navn=str(code)),
        leaching_kg_n_ha=0,
        leaching_detail={},
        db_kr_ha=0,
        db_detail=db_detail,
    )


def _candidate(codes: tuple[int, ...]) -> RotationCandidateEvaluation:
    repeated = (codes * NUM_YEARS)[:NUM_YEARS]
    return RotationCandidateEvaluation(
        ref=RotationCandidateRef(saedskiftevariant="1", variant="1", n_norm_pct="100"),
        active_len=len(codes),
        years=[_year_result(code) for code in repeated],
        avg_leaching_kg_n_ha=0,
        avg_db_kr_ha=0,
        avg_fen=0,
    )


def _field(area_ha: float, locked_to: RotationCandidateEvaluation | None = None):
    locked_id = locked_to.ref.to_id() if locked_to is not None else None
    return SimpleNamespace(
        id="a",
        area_ha=area_ha,
        retention=None,
        kystvand_id=None,
        kvotegivende=True,
        rotation_id=locked_id,
        allowed_rotation_ids=[locked_id] if locked_id else [],
    )


class FenByYearTests(unittest.TestCase):
    def setUp(self):
        # These fixtures are one-year synthetic cycles, independent of loaded
        # reference rotations. Keep the FEN unit tests database-free.
        self.enterContext(
            patch(
                "optimizer.orchestrator.saedskifte_library.get_raw_rotation",
                return_value=((GRASS, None, None),) * NUM_YEARS,
            )
        )

    def test_locked_field_counts_foderenheder_only_in_fe_years(self) -> None:
        candidate = _candidate((GRASS, GRASS, BARLEY))
        fixed = _locked_yearly_field_contribution(_field(10, candidate), [candidate])
        grass, barley = GRASS_FE_HA * 10, 0.0
        self.assertEqual(
            fixed.fen_by_year,
            (grass, grass, barley, grass, grass, barley, grass, grass),
        )

    def test_unlocked_option_carries_one_fen_entry_per_calendar_year(self) -> None:
        # A one-year cycle has a single start year, so the stored candidate is
        # used as-is without re-evaluating it through NLES5 and the DB tables.
        options = _expand_yearly_options(
            _field(4),
            [_candidate((GRASS,))],
            jbnr=1,
            godning=GodningSettings(),
            fdato="20/8",
            precision_dagsbasis=False,
            praecisionsjordbrug=False,
            tidlig_saaning=True,
            mellemafgrode=True,
        )
        self.assertEqual(len(options), 1)
        self.assertEqual(options[0].fen_by_year, (GRASS_FE_HA * 4,) * NUM_YEARS)

    def test_compact_cached_candidates_give_the_same_fen_as_full_ones(self) -> None:
        # The worker reads compact cached candidates, which have no db_detail.
        full = _candidate((GRASS, GRASS, BARLEY))
        compact = parse_optimizer_input(
            optimizer_input(SimulationFieldCandidates(field_id="a", jbnr=1, candidates=[full]))
        ).candidates[0]
        self.assertFalse(hasattr(compact.years[0], "db_detail"))
        self.assertEqual(
            _locked_yearly_field_contribution(_field(10, compact), [compact]).fen_by_year,
            _locked_yearly_field_contribution(_field(10, full), [full]).fen_by_year,
        )
        one_year = _candidate((GRASS,))
        compact_one_year = parse_optimizer_input(
            optimizer_input(SimulationFieldCandidates(field_id="a", jbnr=1, candidates=[one_year]))
        ).candidates[0]
        options = _expand_yearly_options(
            _field(4),
            [compact_one_year],
            jbnr=1,
            godning=GodningSettings(),
            fdato="20/8",
            precision_dagsbasis=False,
            praecisionsjordbrug=False,
            tidlig_saaning=True,
            mellemafgrode=True,
        )
        self.assertEqual(options[0].fen_by_year, (GRASS_FE_HA * 4,) * NUM_YEARS)


ALTERNATING = (60_000.0, 0.0) * (NUM_YEARS // 2)
SHIFTED = (0.0, 60_000.0) * (NUM_YEARS // 2)
STEADY = (20_000.0,) * NUM_YEARS


def _option(key: str, db2: float, fen_by_year: tuple[float, ...]) -> YearlyRotationOption:
    return YearlyRotationOption(
        key=key,
        id=key,
        candidate=_candidate((GRASS,)),
        years=(),
        db2_by_year=(db2,) * NUM_YEARS,
        n_load_by_year=(0.0,) * NUM_YEARS,
        leaching_by_year=(0.0,) * NUM_YEARS,
        fen=sum(fen_by_year) / NUM_YEARS,
        fen_by_year=fen_by_year,
    )


def _locked(fen_by_year: tuple[float, ...]) -> FixedYearlyFieldContribution:
    return FixedYearlyFieldContribution(
        kystvand_id=None,
        db2_by_year=(0.0,) * NUM_YEARS,
        n_load_by_year=(0.0,) * NUM_YEARS,
        leaching_by_year=(0.0,) * NUM_YEARS,
        fen=sum(fen_by_year) / NUM_YEARS,
        fen_by_year=fen_by_year,
    )


def _input(
    options: tuple[YearlyRotationOption, ...],
    min_fen: float | None = None,
    max_fen: float | None = None,
    fixed: tuple[FixedYearlyFieldContribution, ...] = (),
):
    return YearlyOptimizationInput(
        fields=(YearlyFieldInput(id="a", area_ha=10, kystvand_id=None, options=options),),
        fixed_fields=fixed,
        constraints=YearlyConstraintsInput(
            max_n_load_by_kystvandopland_and_year={},
            db2_swing_pct=None,
            min_fen=min_fen,
            max_fen=max_fen,
        ),
        time_limit_seconds=5,
    )


def _solve(*args, **kwargs):
    return solve_yearly(_input(*args, **kwargs))


class YearlyFenBoundTests(unittest.TestCase):
    def setUp(self) -> None:
        # "alternating" earns more and averages 30,000 FE, but has no
        # foderenheder at all every other year; "steady" has 20,000 every year.
        self.options = (
            _option("alternating", 100, ALTERNATING),
            _option("steady", 50, STEADY),
        )

    def test_without_bounds_the_higher_db2_option_wins(self) -> None:
        output = _solve(self.options)
        self.assertEqual(output.status, "OPTIMAL")
        self.assertEqual(output.assignments[0].rotation_id, "alternating")

    def test_minimum_must_hold_in_every_year_not_only_on_average(self) -> None:
        output = _solve(self.options, min_fen=15_000)
        self.assertEqual(output.status, "OPTIMAL")
        self.assertEqual(output.assignments[0].rotation_id, "steady")

    def test_maximum_must_hold_in_every_year_not_only_on_average(self) -> None:
        output = _solve(self.options, max_fen=40_000)
        self.assertEqual(output.status, "OPTIMAL")
        self.assertEqual(output.assignments[0].rotation_id, "steady")

    def test_minimum_no_option_meets_in_every_year_is_infeasible(self) -> None:
        self.assertEqual(_solve(self.options, min_fen=25_000).status, "INFEASIBLE")

    def test_locked_fields_count_toward_each_years_bound(self) -> None:
        # The locked mark fills the even years, so only the shifted start
        # covers the odd ones, even though it earns less.
        options = (
            _option("start_1", 20, ALTERNATING),
            _option("start_2", 10, SHIFTED),
        )
        output = _solve(options, min_fen=30_000, fixed=(_locked(ALTERNATING),))
        self.assertEqual(output.status, "OPTIMAL")
        self.assertEqual(output.assignments[0].rotation_id, "start_2")


class WholeFarmFeedTests(unittest.TestCase):
    def setUp(self):
        self.high = replace(
            _option("grass", 25, (100_000,) * NUM_YEARS), n_load_by_year=(10,) * NUM_YEARS
        )
        self.low = replace(_option("barley", 80, (0,) * NUM_YEARS), candidate=_candidate((BARLEY,)))
        self.farm = _input((self.high, self.low), min_fen=75_000)
        a = replace(self.farm.fields[0], kystvand_id=121)
        self.farm = replace(self.farm, fields=(a, replace(a, id="b")))

    def test_whole_farm_shortfall_under_n_cap_counts_fixed_feed_and_only_eligible_n(self):
        fixed = replace(
            _locked((5_000,) * NUM_YEARS),
            kystvand_id=121,
            kvotegivende=False,
            n_load_by_year=(100,) * NUM_YEARS,
        )
        caps = {121: (5,) + (None,) * (NUM_YEARS - 1)}
        farm = replace(
            self.farm,
            fixed_fields=(fixed,),
            constraints=replace(self.farm.constraints, max_n_load_by_kystvandopland_and_year=caps),
        )
        with (
            patch("optimizer.yearly_engine.search") as solver,
            self.assertRaisesRegex(OptimizationInfeasibleError, r"55\.000.*20\.000"),
        ):
            solve_yearly(farm, require_solution=True)
        solver.assert_not_called()

    def test_crop_area_minimum_and_maximum_limit_feed_using_actual_hectares(self):
        # Two ten-hectare fields, plus five fixed hectares of grass. Either
        # bound leaves at most five flexible hectares of grass in each year.
        fixed = replace(
            _locked((5_000,) * NUM_YEARS), area_ha=5, crop_codes_by_year=(GRASS,) * NUM_YEARS
        )
        for limit in (
            CropAreaLimit(afgrode_kode=GRASS, max_area_ha=10),
            CropAreaLimit(afgrode_kode=BARLEY, min_area_ha=15),
        ):
            farm = replace(
                self.farm,
                fixed_fields=(fixed,),
                constraints=replace(self.farm.constraints, crop_area_limits=(limit,)),
            )
            with (
                self.subTest(limit=limit),
                self.assertRaisesRegex(OptimizationInfeasibleError, r"55\.000.*20\.000"),
            ):
                fractional_feed_hint(farm, time.monotonic() + 5)

    def test_shortfall_bound_uses_all_selected_rotations(self):
        # Low feed cannot meet 15 on this single field, but still contributes to
        # the fractional upper bound: 75% low + 25% high gives 12.5 under the cap.
        high = replace(_option("high", 1, (20,) * NUM_YEARS), n_load_by_year=(20,) * NUM_YEARS)
        farm = _input((high, _option("low", 1, (10,) * NUM_YEARS)), min_fen=15)
        farm = replace(
            farm,
            constraints=replace(
                farm.constraints, max_n_load_by_kystvandopland_and_year={None: (5,) * NUM_YEARS}
            ),
        )
        built = YearlyInputBuild(farm, (), {}, {})
        with (
            patch("optimizer.orchestrator.build_yearly_input", return_value=built),
            self.assertRaisesRegex(OptimizationInfeasibleError, r"12,5.*mindst 2,5"),
        ):
            run_yearly_optimization("farm", "sim", 5, {}, None, frozenset(), "", snapshot=(None,))

    def test_whole_field_conflict_reports_both_feed_and_nitrogen_limits(self):
        with_feed = replace(_option("feed", 1, STEADY), n_load_by_year=(10,) * NUM_YEARS)
        farm = _input((with_feed, _option("no-feed", 1, (0,) * NUM_YEARS)), min_fen=1)
        farm = replace(
            farm,
            constraints=replace(
                farm.constraints, max_n_load_by_kystvandopland_and_year={None: (5,) * NUM_YEARS}
            ),
        )
        built = YearlyInputBuild(farm, (), {}, {})
        with (
            patch("optimizer.orchestrator.build_yearly_input", return_value=built),
            self.assertRaises(OptimizationInfeasibleError) as raised,
        ):
            run_yearly_optimization("farm", "sim", 5, {}, None, frozenset(), "", snapshot=(None,))

        self.assertIn("mindst 1 foderenheder", str(raised.exception))
        self.assertIn("højst 5 kg N", str(raised.exception))

    def test_traded_catchment_does_not_apply_its_untraded_cap(self):
        trade = QuotaTradeSetting(kystvand_id=121, buy_price_kr_per_kg=10, sell_price_kr_per_kg=1)
        farm = replace(
            self.farm,
            constraints=replace(
                self.farm.constraints,
                max_n_load_by_kystvandopland_and_year={121: (0,) * NUM_YEARS},
                kvote_by_kystvandopland={121: 0},
                quota_trades=(trade,),
            ),
        )
        result = solve_yearly(farm, require_solution=True)
        self.assertEqual(result.status, "OPTIMAL")
        self.assertTrue(all(x > 0 for x in result.quota_trades[121]))

    def test_same_rotation_share_across_years_and_no_fractional_plan_returned(self):
        farm = _input((_option("odd", 1, ALTERNATING), _option("even", 1, SHIFTED)), min_fen=30_001)
        with self.assertRaisesRegex(OptimizationInfeasibleError, r"30\.000.*mindst 1 foderenheder"):
            solve_yearly(farm, require_solution=True)
        farm = replace(farm, constraints=replace(farm.constraints, min_fen=30_000))
        # Exactly half of each rotation would work, but the field cannot be split.
        result = solve_yearly(farm, require_solution=True)
        self.assertEqual(result.status, "INFEASIBLE")
        self.assertFalse(result.assignments)

    def test_verified_whole_field_plan_survives_profit_search_timeout(self):
        def time_out_on_profit(model, seconds, gap, **kwargs):
            if kwargs["require_solution"]:
                self.assertTrue(model.has_objective())
                self.assertEqual(len(model.proto.solution_hint.vars), len(model.proto.variables))
                raise OptimizationUnknownError("timed out")
            self.assertFalse(model.has_objective())
            return search(model, seconds, gap, **kwargs)

        progress = []
        with patch("optimizer.yearly_engine.search", side_effect=time_out_on_profit) as searches:
            result = solve_yearly(self.farm, require_solution=True, on_progress=progress.append)
        self.assertEqual(searches.call_count, 2)
        self.assertEqual(result.status, "FEASIBLE")
        self.assertEqual(len(result.assignments), 2)
        self.assertGreaterEqual(result.total_fen, 75_000)
        self.assertIsNone(result.optimality_gap_pct)
        self.assertIsNone(result.db2_upper_bound)
        self.assertEqual(len(progress), 1)
        self.assertEqual(progress[0].net_db2_dkk_per_year, result.total_db2)
        self.assertIsNone(progress[0].optimality_gap_pct)

    def test_previous_rotations_are_verified_before_computing_a_feed_allocation(self):
        with patch("optimizer.yearly_engine.fractional_feed_hint") as lp:
            result = solve_yearly(self.farm, {"a": "grass", "b": "barley"}, require_solution=True)
        lp.assert_not_called()
        self.assertEqual(result.total_db2, 105)

    def test_stopped_profit_search_keeps_verified_rotations_and_trades_without_a_gap(self):
        def stop_profit_search(model, seconds, gap, **kwargs):
            if kwargs["require_solution"]:
                raise OptimizationStopped
            return search(model, seconds, gap, **kwargs)

        farm = replace(
            self.farm,
            constraints=replace(
                self.farm.constraints,
                kvote_by_kystvandopland={121: 0},
                quota_trades=(QuotaTradeSetting(kystvand_id=121, price_kr_per_kg=10),),
            ),
        )
        with patch("optimizer.yearly_engine.search", side_effect=stop_profit_search):
            result = solve_yearly(farm, require_solution=True)
        self.assertEqual(result.status, "FEASIBLE")
        self.assertEqual(len(result.assignments), 2)
        self.assertTrue(all(kg > 0 for kg in result.quota_trades[121]))
        self.assertIsNone(result.optimality_gap_pct)

    def test_inconclusive_previous_rotations_fall_back_to_the_feed_allocation(self):
        def verify_then_solve(model, seconds, gap, **kwargs):
            if searches.call_count == 1:
                self.assertFalse(model.has_objective())
                return None, cp_model.UNKNOWN
            return search(model, seconds, gap, **kwargs)

        with (
            patch("optimizer.yearly_engine.fractional_feed_hint", wraps=fractional_feed_hint) as lp,
            patch("optimizer.yearly_engine.search", side_effect=verify_then_solve) as searches,
        ):
            result = solve_yearly(self.farm, {"a": "barley", "b": "barley"}, require_solution=True)
        lp.assert_called_once()
        self.assertEqual(searches.call_count, 3)
        self.assertEqual(result.total_db2, 105)

    def test_no_lp_hint_continues_normal_profitability_search(self):
        self.assertIsNone(fractional_feed_hint(self.farm, time.monotonic() - 1))
        with (
            patch("optimizer.yearly_engine.fractional_feed_hint", return_value=None),
            patch("optimizer.yearly_engine.search", wraps=search) as searches,
        ):
            result = solve_yearly(self.farm, require_solution=True)
        self.assertEqual(searches.call_count, 1)
        self.assertEqual(result.total_db2, 105)

    def test_verification_timeout_leaves_the_profit_objective_and_all_options_available(self):
        def inconclusive_verification(model, seconds, gap, **kwargs):
            if not kwargs["require_solution"]:
                return None, cp_model.UNKNOWN
            self.assertTrue(model.has_objective())
            return search(model, seconds, gap, **kwargs)

        with patch("optimizer.yearly_engine.search", side_effect=inconclusive_verification):
            result = solve_yearly(self.farm, require_solution=True)
        self.assertEqual(result.status, "OPTIMAL")
        self.assertEqual(result.total_db2, 105)

    def test_no_positive_feed_minimum_or_quota_curve_skips_first_stage(self):
        with patch("optimizer.yearly_engine.fractional_feed_hint") as lp:
            for minimum in (None, 0):
                solve_yearly(
                    replace(self.farm, constraints=replace(self.farm.constraints, min_fen=minimum)),
                    require_solution=True,
                )
            solve_yearly(self.farm)
        lp.assert_not_called()


if __name__ == "__main__":
    unittest.main()
