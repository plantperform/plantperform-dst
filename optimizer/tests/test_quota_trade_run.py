import unittest
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from app.data import optimization_store
from app.domain.field import FieldRecord
from app.domain.optimization import NUM_YEARS, QuotaTradeSetting, SimulationQuotaTrade
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateRef,
    RotationCandidateYearResult,
    RotationYear,
    SimulationFieldCandidates,
)
from app.domain.simulation import Simulation
from optimizer import orchestrator, worker
from optimizer.preparation import PreparedSnapshot

TRADE = QuotaTradeSetting(kystvand_id=1, buy_price_kr_per_kg=35, sell_price_kr_per_kg=30)


def _field(kystvand_id, kvotegivende=True, kvote=100):
    return FieldRecord(
        id=str(kystvand_id),
        farm_id="farm",
        name=str(kystvand_id),
        area_ha=1,
        db2=2_000,
        n_load=150,
        leaching=150,
        kystvand_id=kystvand_id,
        kvotegivende=kvotegivende,
        udledningskvote_mark_kgn=kvote,
    )


def _snapshot(catchments=(1,), kvotes=None, leaching_by_year=(150,) * NUM_YEARS):
    candidate = RotationCandidateEvaluation(
        ref=RotationCandidateRef(saedskiftevariant="1", variant="1", n_norm_pct="100"),
        active_len=1,
        years=[
            RotationCandidateYearResult(
                year=RotationYear(afgrode_kode=1, afgrode_navn="Test"),
                leaching_kg_n_ha=leaching,
                leaching_detail={},
                db_kr_ha=2_000,
                db_detail={},
            )
            for leaching in leaching_by_year
        ],
        avg_leaching_kg_n_ha=sum(leaching_by_year) / len(leaching_by_year),
        avg_db_kr_ha=2_000,
        avg_fen=0,
    )
    fields = [
        _field(catchment, kvote=(kvotes or {}).get(catchment, 100)).model_copy(
            update={
                "rotation_id": candidate.ref.to_id(),
                "allowed_rotation_ids": [candidate.ref.to_id()],
            }
        )
        for catchment in catchments
    ]
    return PreparedSnapshot(
        simulation=Simulation(
            id="sim", farm_id="farm", name="Test", created_at="2026-11-04", rotation_groups={}
        ),
        fields=fields,
        candidates=[
            SimulationFieldCandidates(field_id=field.id, jbnr=1, candidates=[candidate])
            for field in fields
        ],
        contexts={},
        setup_fields={},
    )


class QuotaTradeRunTests(unittest.TestCase):
    def run_optimization(self, trades=(TRADE,), caps=None, snapshot=None):
        return orchestrator.run_yearly_optimization(
            "farm",
            "sim",
            5,
            {} if caps is None else caps,
            None,
            frozenset(),
            "test@example.com",
            snapshot=_snapshot() if snapshot is None else snapshot,
            quota_trades=trades,
        )

    def test_default_quota_produces_the_existing_trade_response(self):
        expected = {
            "kystvandId": 1,
            "tradeKgByYear": {str(2027 + y): 50 for y in range(NUM_YEARS)},
            "buyPriceKrPerKg": 35,
            "sellPriceKrPerKg": 30,
            "sameEachYear": True,
            "paymentKrPerYear": 1_750,
        }

        result = self.run_optimization()

        self.assertEqual(result.quota_trades[0].model_dump(mode="json", by_alias=True), expected)

        # Older saved results can still be opened without migrating their JSON.
        legacy = SimulationQuotaTrade.model_validate({**expected, "kystvandNavn": "Limfjorden"})
        self.assertEqual(legacy, result.quota_trades[0])

    def test_selling_earns_the_sell_price(self):
        result = self.run_optimization(snapshot=_snapshot(kvotes={1: 200}))

        self.assertEqual(result.quota_trades[0].payment_kr_per_year, -1_500)

    def test_a_trade_ignores_the_cap_under_graenser(self):
        for caps in (
            {1: (100.0,) * NUM_YEARS},
            {1: (300.0,) * NUM_YEARS},
            {1: (None,) * NUM_YEARS},
        ):
            with self.subTest(caps=caps):
                result = self.run_optimization(caps=caps)

                self.assertEqual(result.quota_trades[0].payment_kr_per_year, 1_750)

    def test_yearly_trades_average_buy_and_sell_payments(self):
        trade = TRADE.model_copy(update={"same_each_year": False})
        snapshot = _snapshot(leaching_by_year=(150, 50) + (150,) * (NUM_YEARS - 2))

        result = self.run_optimization(trades=(trade,), snapshot=snapshot)

        self.assertEqual(result.quota_trades[0].payment_kr_per_year, (7 * 1_750 - 1_500) / 8)

    def test_short_run_prices_exactly_four_years_of_a_locked_field(self):
        snapshot = _snapshot(leaching_by_year=(150, 50, 100, 100))
        snapshot.simulation.optimization_settings.long_simulation = False
        for same, kgs, payment in [(True, [50] * 4, 1750), (False, [50, -50, 0, 0], 62.5)]:
            trade = TRADE.model_copy(update={"same_each_year": same})
            result = self.run_optimization(trades=(trade,), snapshot=snapshot)
            self.assertEqual(result.quota_trades[0].payment_kr_per_year, payment)
            self.assertEqual(
                result.quota_trades[0].trade_kg_by_year,
                dict(zip(range(2027, 2031), kgs, strict=True)),
            )
            self.assertEqual(result.output.total_n_load_kg, 100)
            self.assertEqual(result.output.db2_upper_bound, 2000 - payment)

    def test_yearly_trade_mode_is_preserved_in_the_response(self):
        trade = TRADE.model_copy(update={"same_each_year": False})

        result = self.run_optimization(trades=(trade,))

        self.assertFalse(result.quota_trades[0].same_each_year)

    def test_each_catchment_uses_its_own_prices(self):
        trades = (
            TRADE,
            QuotaTradeSetting(kystvand_id=2, buy_price_kr_per_kg=8, sell_price_kr_per_kg=5),
        )
        snapshot = _snapshot(catchments=(2, 1), kvotes={2: 200})

        result = self.run_optimization(trades=trades, snapshot=snapshot)

        self.assertEqual(
            {trade.kystvand_id: trade.payment_kr_per_year for trade in result.quota_trades},
            {1: 1_750, 2: -250},
        )

    def test_free_quota_has_no_payment(self):
        trade = QuotaTradeSetting(kystvand_id=1, buy_price_kr_per_kg=0, sell_price_kr_per_kg=0)

        result = self.run_optimization(trades=(trade,))

        self.assertEqual(result.quota_trades[0].payment_kr_per_year, 0)

    def test_crop_db2_excludes_quota_payments(self):
        result = self.run_optimization()

        self.assertEqual(result.output.total_db2, 2_000)


class QuotaTradeWorkerTests(unittest.TestCase):
    def test_persists_quota_error_details_without_changing_the_failure_code(self):
        run_id = str(uuid4())
        snapshot = _snapshot()
        context = SimpleNamespace(get_remaining_time_in_millis=lambda: 70_000)
        cases = [
            (
                {"quotaTrades": [{**TRADE.model_dump(by_alias=True), "kystvandId": 109}]},
                "INVALID_INPUT",
                {"kind": "quota_trade_no_fields", "kystvandId": 109},
            ),
            (
                {"maxNLoadByKystvandopland": [{"kystvandId": 1, "maxNLoadByYear": {2028: 75}}]},
                "INFEASIBLE",
                {
                    "kind": "quota_shortfall",
                    "shortfalls": [
                        {
                            "kystvandId": 1,
                            "calendarYear": 2028,
                            "minimumLoadKgN": 150,
                            "limitKgN": 75,
                        }
                    ],
                },
            ),
        ]
        for parameters, code, detail in cases:
            row = {
                "kind": "yearly",
                "input_revision": 0,
                "requested_by": "test@example.com",
                "attempts": 0,
                "parameters": {"expected_revision": 0, "run_id": run_id, **parameters},
            }
            with (
                self.subTest(code=code),
                patch.object(optimization_store, "claim", return_value=(row, "farm", "token")),
                patch.object(optimization_store, "load_snapshot", return_value=snapshot),
                patch.object(optimization_store, "finish", return_value=True) as finish,
                patch.object(worker, "prepare", return_value=snapshot),
            ):
                worker.execute("sim", run_id, context)
                error = finish.call_args.kwargs["error"]
                self.assertEqual((error["code"], error["detail"]), (code, detail))

    def test_a_yearly_run_passes_the_trades_on_and_stores_the_chosen_ones(self):
        run_id = str(uuid4())
        row = {
            "kind": "yearly",
            "input_revision": 0,
            "requested_by": "test@example.com",
            "attempts": 0,
            "parameters": {
                "expected_revision": 0,
                "run_id": run_id,
                "quotaTrades": [{"kystvandId": 1, "buyPriceKrPerKg": 35, "sellPriceKrPerKg": 30}],
            },
        }
        snapshot = PreparedSnapshot(
            simulation=Simulation(id="sim", farm_id="farm", name="Test", created_at="2026-11-04"),
            fields=[],
            candidates=[],
            contexts={},
            setup_fields={},
            fields_before=[],
        )
        chosen = SimulationQuotaTrade(
            kystvand_id=1,
            trade_kg_by_year={2027 + y: -50 for y in range(NUM_YEARS)},
            buy_price_kr_per_kg=35,
            sell_price_kr_per_kg=30,
            same_each_year=True,
            payment_kr_per_year=-1_500,
        )
        solved = SimpleNamespace(
            output=SimpleNamespace(
                status="OPTIMAL",
                optimality_gap_pct=0.0,
                gap_limit_pct=0.2,
                total_db2=1,
                total_n_load_kg=0,
                total_leaching_kg=0,
                total_fen=0,
                assignments=[],
            ),
            fields=[],
            selected_candidates={},
            quota_trades=(chosen,),
        )
        context = SimpleNamespace(get_remaining_time_in_millis=lambda: 70_000)

        with (
            patch.object(optimization_store, "claim", return_value=(row, "farm", "token")),
            patch.object(optimization_store, "load_snapshot", return_value=snapshot),
            patch.object(optimization_store, "finish", return_value=True) as finish,
            patch.object(worker, "prepare", return_value=snapshot),
            patch.object(worker, "hydrate", return_value={}),
            patch.object(worker, "run_yearly_optimization", return_value=solved) as yearly,
        ):
            worker.execute("sim", run_id, context)

        self.assertEqual(yearly.call_args.kwargs["quota_trades"], (TRADE,))
        response = finish.call_args.kwargs["output"]["response"]
        self.assertEqual(response["quota_trades"], [chosen.model_dump(mode="json")])
        self.assertEqual(response["gap_limit_pct"], 0.2)


if __name__ == "__main__":
    unittest.main()
