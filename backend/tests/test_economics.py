"""Economics calculations, access and explicit job lifecycle in disposable schemas."""

import importlib.util
import unittest
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi import FastAPI
from fastapi.testclient import TestClient
from legacy_candidates import caches
from pydantic import ValidationError
from sqlalchemy import insert, select, update
from test_optimizer_lifecycle import CONTEXT, EMAIL, DatabaseTests
from test_optimizer_lifecycle import candidate as sample_candidate

from app import main
from app.api.v0 import economics as api
from app.auth import AuthenticatedUser, current_user
from app.data import economics_recalculation_store as recalc_store
from app.data import (
    economics_store,
    membership,
    optimizer_inputs,
    read_model_store,
    repository,
    simulation_settings_store,
)
from app.data.db import (
    afgroede_norm_lookup_table,
    afgroede_table,
    app_user_table,
    arbejdsmaengde_table,
    arbejdssats_table,
    dyrkningsomkostning_table,
    economics_module_member_table,
    economics_module_table,
    farm_member_table,
    farm_table,
    halmudbytte_table,
    metadata,
    prisliste_table,
    salgspris_table,
)
from app.data.db import (
    optimization_run_table as runs,
)
from app.data.db import (
    simulation_table as setups,
)
from app.domain.economics import (
    SIGNED_PRICE_IDS,
    CreateEconomicsModuleRequest,
    CropBudgets,
    EconomicsConflictError,
    EconomicsModuleNotFoundError,
    EconomicsOverrides,
    RecalculateEconomicsRequest,
    SelectEconomicsRequest,
    UpdateEconomicsModuleRequest,
)
from app.domain.field import FieldRecord
from app.domain.optimization import OptimizeSimulationRequest
from app.domain.rotation_candidate import (
    RotationCandidateEvaluation,
    RotationCandidateYearResult,
    RotationYear,
    SimulationFieldCandidates,
)
from app.domain.simulation import CreateSimulationRequest, GodningSettings, Simulation
from app.services import read_models
from app.services.calculation import CalculationFailedError
from app.services.economics import budget, jobs, overrides
from app.services.economics import db_calculator as calculator
from app.services.economics import runner as economics_worker
from app.services.optimization import jobs as optimization_jobs
from optimizer import worker as optimizer_worker

OTHER = "other@example.com"
SALE = overrides.identifier("sale", 1, "Konventionel", "")
STRAW = overrides.identifier("straw", 1, "Konventionel", "")
RATE = overrides.identifier("rate", "Pløjning", "JB5-6", None, "")
WORK = overrides.quantity_id(1, "work", "Konventionel", "JB5-6", "", "Markarbejde", "Pløjning")


class EconomicsValidationTests(unittest.TestCase):
    def test_numeric_constraints(self):
        for value in (-1, float("nan"), float("inf"), "10", True):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                EconomicsOverrides(prices={SALE: value})
            with self.subTest(value=value), self.assertRaises(ValidationError):
                EconomicsOverrides(quantities={WORK: value})
        for value in (-100, -101, float("inf"), float("nan"), True):
            with self.subTest(value=value), self.assertRaises(ValidationError):
                EconomicsOverrides(yieldPct={"1": value})
        self.assertEqual(EconomicsOverrides(prices={SALE: 0}).prices[SALE], 0)
        self.assertEqual(EconomicsOverrides(yieldPct={"1": -99}).yield_pct["1"], -99)

    def test_only_the_early_sowing_prices_can_be_a_saving(self):
        signed = {
            overrides.identifier("list", f"Tidlig såning, {part}")
            for part in ("udsæd", "etablering")
        }
        self.assertEqual(SIGNED_PRICE_IDS, signed)
        for price_id in signed:
            self.assertEqual(EconomicsOverrides(prices={price_id: -150}).prices[price_id], -150)
        with self.assertRaises(ValidationError):
            EconomicsOverrides(prices={overrides.identifier("list", "Efterafgrøde, udsæd"): -1})

    def test_empty_and_order_independent_cache_keys(self):
        self.assertEqual(EconomicsOverrides().cache_key(), "")
        left = EconomicsOverrides(prices={"b": 2, "a": 1})
        right = EconomicsOverrides(prices={"a": 1, "b": 2})
        self.assertEqual(left.cache_key(), right.cache_key())
        self.assertNotEqual(left.cache_key(), EconomicsOverrides(prices={"a": 2}).cache_key())

    def test_blank_and_null_names(self):
        for name in ("", " ", None):
            with self.assertRaises(ValidationError):
                CreateEconomicsModuleRequest(name=name)
            with self.assertRaises(ValidationError):
                UpdateEconomicsModuleRequest(expectedRevision=0, name=name)
        self.assertEqual(CreateEconomicsModuleRequest(name=" Mine ").name, "Mine")


class CatchCropCategoryTests(unittest.TestCase):
    def test_every_efterafgroede_type_is_priced_as_efterafgroede(self):
        for udlaeg_kode in (950, 951, 952, 953, 954, 968, 970):
            with self.subTest(udlaeg_kode=udlaeg_kode):
                # Only majshelsæd has posts of its own; majs til modenhed has not.
                self.assertEqual(
                    [calculator._udlaeg_kategori(udlaeg_kode, crop) for crop in (1, 5, 216)],
                    ["Efterafgrøde", "Efterafgrøde", "Efterafgrøde, majshelsæd"],
                )


class RepricePickTests(unittest.TestCase):
    def reprice(self, setup, pick, chosen):
        with patch.object(
            economics_worker,
            "recalculate_document",
            side_effect=lambda value, *_: {**value, "priced": True},
        ):
            economics_worker._reprice_pick(setup, pick, chosen, None, None, 5)
        return setup

    def test_a_field_off_its_pick_or_without_a_rotation_has_the_pick_priced_as_a_copy(self):
        pick = sample_candidate(100, "1").model_dump(mode="json")
        for chosen in (sample_candidate(100, "2"), None):
            with self.subTest(chosen=chosen is not None):
                setup = self.reprice({}, pick, chosen)
                self.assertEqual(setup["economics_pick"], {**pick, "priced": True})

    def test_a_field_on_its_pick_keeps_no_copy_and_loses_a_stale_one(self):
        pick = sample_candidate(100, "1")
        stale = {"economics_pick": {"stale": True}}
        setup = self.reprice(stale, pick.model_dump(mode="json"), pick)
        self.assertNotIn("economics_pick", setup)

    def test_same_rotation_on_another_horizon_does_not_replace_the_saved_pick(self):
        pick = sample_candidate(100)
        current = sample_candidate(200)
        current.years = current.years[:4]
        setup = self.reprice({}, pick.model_dump(mode="json"), current)
        setup["economics_candidate"] = current.model_dump(mode="json")
        repriced = read_model_store.repriced_picks({"field": setup}, {"field": pick})
        self.assertEqual(len(repriced["field"].years), 8)
        self.assertEqual(repriced["field"].avg_db_kr_ha, 100)

    def test_a_field_without_a_pick_keeps_no_copy(self):
        stale = {"economics_pick": {"stale": True}}
        setup = self.reprice(stale, None, sample_candidate(100, "1"))
        self.assertNotIn("economics_pick", setup)


class EconomicsMissingViewTests(unittest.TestCase):
    @staticmethod
    def year(missing):
        return RotationCandidateYearResult(
            year=RotationYear(afgrode_kode=900, afgrode_navn="900"),
            leaching_kg_n_ha=0,
            leaching_detail={},
            db_kr_ha=0,
            db_detail={"economics_missing": missing},
        )

    def test_the_year_values_carry_the_flag(self):
        candidate = SimpleNamespace(years=[self.year(True), self.year(False)], active_len=2)
        self.assertEqual(
            [year["economics_missing"] for year in read_models.compact_years(candidate)],
            [True, False],
        )

    def test_a_mark_has_no_economics_when_every_year_has_none(self):
        def mark(field_id):
            return FieldRecord(
                id=field_id, farm_id="farm", db2=0, n_load=0, leaching=0, name=field_id, area_ha=2
            )

        def year(missing):
            return dict(leaching_kg_n_ha=0, db_kr_ha=0, fen_fe_ha=0, economics_missing=missing)

        field_years = {
            "locked": [year(True)] * 8,
            "mixed": [year(True), year(False)],
            "uncalculated": [],
        }
        data, _ = read_models.simulation_data(
            [mark(field_id) for field_id in field_years],
            {},
            field_years,
            catalog=[],
            contributions={},
        )
        self.assertEqual(
            {field["id"]: field["economics_missing"] for field in data["fields"]},
            {"locked": True, "mixed": False, "uncalculated": False},
        )


class EconomicsDatabaseTests(DatabaseTests):
    def setUp(self):
        super().setUp()
        tables = [
            economics_module_table,
            economics_module_member_table,
            afgroede_table,
            afgroede_norm_lookup_table,
            salgspris_table,
            halmudbytte_table,
            arbejdssats_table,
            arbejdsmaengde_table,
            dyrkningsomkostning_table,
            prisliste_table,
        ]
        metadata.create_all(self.engine, tables=tables)
        self.enterContext(patch.object(calculator, "SessionLocal", self.sessions))
        self.enterContext(patch.object(overrides, "SessionLocal", self.sessions))
        self.enterContext(patch.object(budget, "SessionLocal", self.sessions))
        self.enterContext(
            patch.object(
                calculator, "_afgroeder_i_saedskifter", return_value=frozenset({1, 11, 216})
            )
        )
        calculator.clear_lookup_cache()
        self.addCleanup(calculator.clear_lookup_cache)
        with self.sessions.begin() as session:
            session.execute(update(app_user_table).values(verified_at=datetime.now(UTC)))
            session.execute(
                insert(app_user_table).values(
                    email=OTHER, password_hash="test", verified_at=datetime.now(UTC)
                )
            )
            for index, (code, unit) in enumerate(((1, "hkg"), (11, "hkg"), (216, "FE/ha")), 1):
                session.execute(
                    insert(afgroede_table).values(
                        afgroedekode=code,
                        navn=str(code),
                        udbytteenhed=unit,
                        grundbetaling=True,
                        landbrugsareal=True,
                    )
                )
                session.execute(
                    insert(afgroede_norm_lookup_table).values(
                        source_order=index,
                        jb_nr=5,
                        afgroedekode=code,
                        jb_gruppe="JB5-6",
                        vanding="Uvandet",
                        udbyttenorm=60,
                        n_norm=175,
                        driftsform="Konventionel",
                    )
                )
                session.execute(
                    insert(salgspris_table).values(
                        source_order=index,
                        afgroedekode=code,
                        driftsform="Konventionel",
                        kvalitet="",
                        salgspris=100,
                        enhed="kr/hkg",
                        halm_pris_kr_kg=0.5,
                    )
                )
                session.execute(
                    insert(halmudbytte_table).values(
                        source_order=index,
                        afgroedekode=code,
                        jordbonitet="JB5-6",
                        halm_udbytte_kg_ha=1000,
                    )
                )
                session.execute(
                    insert(arbejdsmaengde_table).values(
                        source_order=index,
                        afgroedekode=code,
                        driftsform="Konventionel",
                        jordbonitet="JB5-6",
                        kvalitet="",
                        kategori="Markarbejde",
                        behandling="Pløjning",
                        antal=2,
                    )
                )
            session.execute(
                insert(salgspris_table).values(
                    source_order=4,
                    afgroedekode=1,
                    driftsform="Økologisk",
                    kvalitet="",
                    salgspris=200,
                    enhed="kr/hkg",
                    halm_pris_kr_kg=0.5,
                )
            )
            session.execute(
                insert(arbejdssats_table).values(
                    source_order=1,
                    behandling="Pløjning",
                    jordbonitet="JB5-6",
                    afgroedekode=None,
                    driftsform="",
                    pris_kr_per_enhed=100,
                    enhed="kr/gang",
                    kilde="SEGES",
                )
            )
            session.execute(
                insert(dyrkningsomkostning_table).values(
                    source_order=1,
                    afgroedekode=11,
                    driftsform="Konventionel",
                    kategori="Udsæd",
                    behandling="Udsæd",
                    udgift_kr_ha=100,
                )
            )
            for index, (post, price, unit) in enumerate(
                (
                    ("Handelsgødning, kvælstof (N)", 10, "kr/enhed"),
                    ("Handelsgødning, udbringning", 100, "kr/enhed"),
                    ("Grundbetaling (estimat)", 1000, "kr/enhed"),
                    ("Grundbeløb (basis)", 500, "kr/enhed"),
                    ("Tillæg for reduceret N-tilførsel", 650, "kr/enhed"),
                    ("Stivelseskartofler", 200, "kr/enhed"),
                    ("Gylleudbringning, slæbeslanger", 24, "ton"),
                    ("Husdyrgødning, køb", 0, "ton"),
                ),
                1,
            ):
                session.execute(
                    insert(prisliste_table).values(
                        source_order=index,
                        post=post,
                        kategori="Gødning",
                        type="Omkostning",
                        pris=price,
                        enhed=unit,
                    )
                )
        app = FastAPI()
        app.include_router(api.router, prefix="/api/v0")
        app.dependency_overrides[current_user] = lambda: AuthenticatedUser(email=EMAIL)
        self.client = TestClient(app)

    def module(self, **values):
        return economics_store.create_module(
            CreateEconomicsModuleRequest(name="Mine", overrides=EconomicsOverrides(**values)), EMAIL
        )

    def select_module(self, module, revision=0):
        return recalc_store.select_module(
            "farm",
            "sim",
            SelectEconomicsRequest(expectedRevision=revision, economicsModuleId=module.id),
            EMAIL,
        )

    def submit_recalculation(self, revision, **values):
        request = RecalculateEconomicsRequest(
            expectedRevision=revision, requestId=uuid4(), **values
        )
        _, job = recalc_store.submit("farm", "sim", request, EMAIL)
        simulation = repository.get_simulation("farm", "sim", EMAIL)
        envelope = job.envelope()
        return simulation, request, envelope

    def test_http_recalculation_returns_completed_values_and_never_queues(self):
        self.install_calculation_inputs()
        run = self.submit()
        optimizer_worker.execute("sim", run.run_id, CONTEXT)
        selected = self.select_module(self.module(prices={SALE: 150}))
        request = RecalculateEconomicsRequest(expectedRevision=selected.revision, requestId=uuid4())
        self.queue.reset_mock()
        with patch.dict(
            main.app.dependency_overrides, {current_user: lambda: AuthenticatedUser(email=EMAIL)}
        ):
            client = TestClient(main.app)
            response = client.post(
                "/api/v0/farms/farm/simulations/sim/economics/recalculate",
                json=request.model_dump(mode="json", by_alias=True),
            )
            repeated = client.post(
                "/api/v0/farms/farm/simulations/sim/economics/recalculate",
                json=request.model_dump(mode="json", by_alias=True),
            )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["creationStatus"], "done")
        self.assertEqual(response.json()["economicsSnapshot"]["overrides"]["prices"][SALE], 150)
        self.assertEqual(repeated.json(), response.json())
        self.queue.send_message.assert_not_called()

    def test_http_timeout_is_persisted_and_explicit_retry_completes(self):
        request = RecalculateEconomicsRequest(expectedRevision=0, requestId=uuid4())
        expired = SimpleNamespace(get_remaining_time_in_millis=lambda: 0)
        with patch.dict(
            main.app.dependency_overrides, {current_user: lambda: AuthenticatedUser(email=EMAIL)}
        ):
            client = TestClient(main.app)
            with patch.object(jobs, "CalculationContext", return_value=expired):
                response = client.post(
                    "/api/v0/farms/farm/simulations/sim/economics/recalculate",
                    json=request.model_dump(mode="json", by_alias=True),
                )
            self.assertEqual(response.status_code, 504)
            failed = repository.get_simulation("farm", "sim", EMAIL)
            self.assertEqual(failed.creation_status, "failed")
            self.assertTrue(failed.economics_recalculation_failed)
            retried = client.post("/api/v0/farms/farm/simulations/sim/economics/recalculate/retry")
        self.assertEqual(retried.status_code, 200, retried.text)
        self.assertEqual(retried.json()["creationStatus"], "done")
        self.assertFalse(retried.json()["economicsRecalculationFailed"])
        self.queue.send_message.assert_not_called()

    def install_calculation_inputs(self):
        with self.sessions.begin() as session:
            rows = session.execute(select(caches)).all()
            for row in rows:
                data = row.data
                for candidate in data["candidates"]:
                    for year in candidate["years"]:
                        year["db_detail"] = calculator.calculate_db(1, "Konventionel", 5, mncs=175)
                        year["db_kr_ha"] = year["db_detail"]["db"]
                    candidate["avg_db_kr_ha"] = year["db_kr_ha"]
                session.execute(
                    update(caches)
                    .where(caches.c.id == row.id)
                    .values(
                        data=data,
                        optimizer_input=optimizer_inputs.optimizer_input(
                            SimulationFieldCandidates.model_validate(data)
                        ),
                    )
                )

    def test_crud_duplicate_and_membership(self):
        module = self.module(prices={SALE: 150})
        self.assertEqual(economics_store.list_modules(OTHER)[0].id, "standard")
        with self.assertRaises(EconomicsModuleNotFoundError):
            economics_store.get_module(module.id, OTHER)
        with self.sessions.begin() as session:
            self.assertEqual(
                membership.modules.add(session, module.id, EMAIL, OTHER, "editor"), "added"
            )
        updated = economics_store.update_module(
            module.id, UpdateEconomicsModuleRequest(expectedRevision=0, name="Renamed"), OTHER
        )
        self.assertEqual(updated.revision, 1)
        self.assertEqual(updated.overrides.prices[SALE], 150)
        copied = economics_store.duplicate_module(module.id, OTHER)
        self.assertNotEqual(copied.id, module.id)
        with self.sessions.begin() as session:
            roster = membership.modules.list(session, copied.id, OTHER)
            self.assertEqual([(entry.email, entry.role) for entry in roster], [(OTHER, "editor")])
            self.assertEqual(
                membership.modules.change(session, module.id, OTHER, EMAIL, None), "removed"
            )
            self.assertEqual(
                membership.modules.change(session, module.id, OTHER, OTHER, None), "last_member"
            )
        economics_store.delete_module(module.id, OTHER)
        self.assertEqual(economics_store.get_module(copied.id, OTHER).overrides.prices[SALE], 150)

    def test_members_require_verified_users_and_normalize_email(self):
        module = self.module()
        path = f"/api/v0/economics-modules/{module.id}/memberships"
        missing = self.client.post(path, json={"email": "missing@example.com", "role": "editor"})
        self.assertEqual(missing.status_code, 404)
        response = self.client.post(path, json={"email": " OTHER@example.com ", "role": "editor"})
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json(), {"email": OTHER, "role": "editor"})
        self.assertEqual(
            self.client.post(path, json={"email": OTHER, "role": "editor"}).status_code, 409
        )

    def test_api_standard_immutable_and_copyable(self):
        self.assertEqual(
            self.client.patch(
                "/api/v0/economics-modules/standard",
                json={"expectedRevision": 0, "name": "Changed"},
            ).status_code,
            422,
        )
        self.assertEqual(self.client.delete("/api/v0/economics-modules/standard").status_code, 422)
        response = self.client.post("/api/v0/economics-modules/standard/duplicate")
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(
            response.json()["overrides"],
            {"prices": {}, "quantities": {}, "yieldPct": {}, "cropCorrections": {}},
        )

    def test_unknown_identifiers_and_revision_conflicts(self):
        for values in (
            dict(prices={"bad": 1}),
            dict(quantities={"bad": 1}),
            dict(yieldPct={"999999": 1}),
            dict(cropCorrections={"999999": 1}),
        ):
            with self.subTest(values=values), self.assertRaises(ValueError):
                self.module(**values)
        module = self.module()
        with self.assertRaises(EconomicsConflictError):
            economics_store.update_module(
                module.id, UpdateEconomicsModuleRequest(expectedRevision=99, name="Changed"), EMAIL
            )
        self.assertEqual(
            self.client.patch(
                f"/api/v0/economics-modules/{module.id}",
                json={"expectedRevision": 0, "overrides": None},
            ).status_code,
            422,
        )

    def test_price_variants_shared_rates_quantities_and_zero(self):
        base = calculator.calculate_db(1, "Konventionel", 5, mncs=175)
        changed = calculator.calculate_db(
            1,
            "Konventionel",
            5,
            mncs=175,
            economics_key=EconomicsOverrides(
                prices={SALE: 150, RATE: 200}, quantities={WORK: 3}
            ).cache_key(),
        )
        self.assertEqual(changed["salgspris"], 150)
        self.assertEqual(changed["markarbejde"], 600)
        organic = calculator.calculate_db(
            1,
            "Økologisk",
            5,
            mncs=175,
            economics_key=EconomicsOverrides(prices={SALE: 150}).cache_key(),
        )
        self.assertEqual(organic["salgspris"], 200)
        zero = calculator.calculate_db(
            1,
            "Konventionel",
            5,
            mncs=175,
            economics_key=EconomicsOverrides(
                prices={SALE: 0, STRAW: 0}, quantities={WORK: 0}
            ).cache_key(),
        )
        self.assertEqual(zero["indtaegt"], 0)
        self.assertEqual(zero["markarbejde"], 0)
        self.assertEqual(
            base,
            calculator.calculate_db(
                1, "Konventionel", 5, mncs=175, economics_key=EconomicsOverrides().cache_key()
            ),
        )

    def test_yield_fen_and_physical_allocations(self):
        base = calculator.calculate_db(216, "Konventionel", 5, mncs=175)
        modified = calculator.calculate_db(
            216,
            "Konventionel",
            5,
            mncs=175,
            economics_key=EconomicsOverrides(yieldPct={"216": 20}).cache_key(),
        )
        self.assertEqual(modified["udbytte"], base["udbytte"] * 1.2)
        self.assertEqual(modified["mncs"], base["mncs"])
        self.assertEqual(modified["halm_indtaegt"], base["halm_indtaegt"] * 1.2)
        self.assertEqual(modified["goedning"], base["goedning"])

    def test_catalog_stable_identifiers_and_context(self):
        catalog = overrides.assumptions()
        self.assertIn(SALE, {p["id"] for p in catalog["prices"]})
        self.assertIn(WORK, {q["id"] for q in catalog["quantities"]})
        with self.sessions.begin() as session:
            session.execute(
                update(salgspris_table).values(source_order=salgspris_table.c.source_order + 10)
            )
        self.assertEqual(overrides.assumptions(), catalog)

    def test_farm_budgets_price_out_to_the_calculated_db(self):
        fields = [
            SimpleNamespace(
                jbnr=5,
                area_ha=10,
                crop_rotation=[SimpleNamespace(afgrode_kode=1), SimpleNamespace(afgrode_kode=11)],
            ),
            SimpleNamespace(jbnr=3, area_ha=8, crop_rotation=[SimpleNamespace(afgrode_kode=999)]),
        ]
        simulation = Simulation(
            id="sim",
            farm_id="farm",
            name="Budget",
            created_at="2026-11-04",
            godning={
                "driftsform": "Konventionel",
                "only_organic": False,
                "org_mineral_n": 50,
                "n_indhold_kg_per_ton": 5.0,
            },
        )
        url = "/api/v0/farms/farm/economics/budgets"
        with (
            patch.object(budget, "list_fields", return_value=fields),
            patch.object(budget, "list_simulations", return_value=[simulation]),
            patch.object(budget, "scenario_afgrodekoder", return_value={216, 11}),
        ):
            budgets = self.client.get(url).json()
            manured = self.client.get(url, params={"simulationId": "sim"}).json()
            organic = self.client.get(url, params={"farmingSystem": "Økologisk"}).json()
            self.assertEqual(self.client.get(url, params={"simulationId": "x"}).status_code, 404)
        self.assertEqual(budgets["jbNr"], 5)
        self.assertEqual([crop["cropCode"] for crop in budgets["crops"]], [1, 11, 216])
        mineral_n = overrides.quantity_id(1, "fertiliser", "mineralN")
        self.assertEqual(
            [
                line["quantity"]
                for line in manured["crops"][0]["costs"]
                if line["quantityId"] == mineral_n
            ],
            [125],
        )
        defaults = {price["id"]: price["value"] for price in budgets["prices"]}
        plowing = next(line for line in budgets["crops"][0]["costs"] if line["quantityId"] == WORK)
        self.assertEqual(
            (plowing["quantity"], plowing["quantityUnit"], plowing["priceId"]),
            (2, "gange", RATE),
        )
        self.assertEqual(
            next(price for price in budgets["prices"] if price["id"] == RATE)["source"], "SEGES"
        )

        def priced_db(crop, changes):
            yield_factor = 1 + changes.yield_pct.get(str(crop["cropCode"]), 0) / 100
            total = 0.0
            for section, sign in (("revenue", 1), ("subsidies", 1), ("costs", -1)):
                for line in crop[section]:
                    quantity = changes.quantities.get(line["quantityId"], line["quantity"])
                    if line["followsYield"]:
                        quantity *= yield_factor
                    price = changes.prices.get(line["priceId"], defaults[line["priceId"]])
                    total += sign * quantity * price
            return round(total)

        for changes in (
            EconomicsOverrides(),
            EconomicsOverrides(prices={SALE: 150, RATE: 200}, quantities={WORK: 3}),
            EconomicsOverrides(yieldPct={"1": 10, "11": -20}),
        ):
            for crop in budgets["crops"]:
                with self.subTest(crop=crop["cropCode"], changes=changes):
                    self.assertEqual(
                        priced_db(crop, changes),
                        calculator.calculate_db(
                            crop["cropCode"], "Konventionel", 5, economics_key=changes.cache_key()
                        )["db"],
                    )
        defaults.update({price["id"]: price["value"] for price in manured["prices"]})
        self.assertEqual(
            priced_db(manured["crops"][0], EconomicsOverrides()),
            calculator.calculate_db(
                1, "Konventionel", 5, org_mineral_n_applied=50, husdyrgodning_ton_pr_ha=10.0
            )["db"],
        )
        self.assertNotIn(mineral_n, [line["quantityId"] for line in organic["crops"][0]["costs"]])
        defaults.update({price["id"]: price["value"] for price in organic["prices"]})
        # Økologisk husdyrgødning covers the whole norm, whatever org_mineral_n says. Without a
        # simulation the budget is fertilised with the standard svinegylle at 6 kg utilized N
        # per tonne.
        organic_norm = calculator.calculate_db(1, "Økologisk", 5, only_organic=True)["mncs"]
        self.assertEqual(organic["standardManure"], dict(name="Svinegylle", nKgPerTon=6))
        self.assertIsNone(budgets["standardManure"])
        self.assertIsNone(manured["standardManure"])
        spreading_quantity = overrides.quantity_id(1, "fertiliser", "manureSpreading")
        self.assertEqual(
            [
                line["quantity"]
                for line in organic["crops"][0]["costs"]
                if line["quantityId"] == spreading_quantity
            ],
            [organic_norm / 6.0],
        )
        self.assertEqual(
            priced_db(organic["crops"][0], EconomicsOverrides()),
            calculator.calculate_db(
                1,
                "Økologisk",
                5,
                only_organic=True,
                org_mineral_n_applied=organic_norm,
                husdyrgodning_ton_pr_ha=organic_norm / 6.0,
            )["db"],
        )

    def test_farm_budgets_add_the_irrigation_rows_on_request(self):
        # A sand farm's budgets can be seen with irrigation: the rows of the
        # irrigated sheet join the costs, and the response says so.
        fields = [
            SimpleNamespace(jbnr=3, area_ha=10, crop_rotation=[SimpleNamespace(afgrode_kode=1)])
        ]
        with self.sessions.begin() as session:
            for index, (behandling, antal) in enumerate(
                (("Såning og høst", 1), ("Vanding pr millimeter", 100)), 60
            ):
                session.execute(
                    insert(arbejdsmaengde_table).values(
                        source_order=index,
                        afgroedekode=1,
                        driftsform="Konventionel",
                        jordbonitet="JB1-4",
                        kvalitet="",
                        kategori="Markarbejde",
                        behandling=behandling,
                        antal=antal,
                    )
                )
                session.execute(
                    insert(arbejdssats_table).values(
                        source_order=index,
                        behandling=behandling,
                        jordbonitet="JB1-4",
                        afgroedekode=None,
                        driftsform="",
                        pris_kr_per_enhed=1000 if antal == 1 else 5,
                        enhed="kr/gang" if antal == 1 else "kr/mm",
                        kilde="SEGES",
                    )
                )
        calculator.clear_lookup_cache()
        url = "/api/v0/farms/farm/economics/budgets"
        with (
            patch.object(budget, "list_fields", return_value=fields),
            patch.object(budget, "list_simulations", return_value=[]),
        ):
            dry = self.client.get(url).json()
            irrigated = self.client.get(url, params={"irrigated": "true"}).json()

        def field_work(budgets):
            return [
                (line["label"], line["quantity"], line["quantityUnit"])
                for line in budgets["crops"][0]["costs"]
                if line["category"] == "Markarbejde"
            ]

        self.assertEqual(
            (dry["irrigated"], field_work(dry)), (False, [("Såning og høst", 1, "gange")])
        )
        self.assertEqual(
            (irrigated["irrigated"], field_work(irrigated)),
            (True, [("Såning og høst", 1, "gange"), ("Vanding pr millimeter", 100, "mm")]),
        )

    def test_farm_budgets_name_the_yield_norm_without_and_with_irrigation(self):
        # On a sand farm every crop shows its norm both ways, the irrigated one
        # being what a vandingsmark gets; on other soil types there is one norm.
        with self.sessions.begin() as session:
            for index, (vanding, norm) in enumerate((("Uvandet", 47), ("Vandet", 59)), 70):
                session.execute(
                    insert(afgroede_norm_lookup_table).values(
                        source_order=index,
                        jb_nr=3,
                        afgroedekode=1,
                        jb_gruppe="JB1-4",
                        vanding=vanding,
                        udbyttenorm=norm,
                        n_norm=140,
                        driftsform="Konventionel",
                    )
                )
        calculator.clear_lookup_cache()
        url = "/api/v0/farms/farm/economics/budgets"
        norms = {}
        for jbnr in (3, 5):
            fields = [
                SimpleNamespace(
                    jbnr=jbnr, area_ha=10, crop_rotation=[SimpleNamespace(afgrode_kode=1)]
                )
            ]
            with (
                patch.object(budget, "list_fields", return_value=fields),
                patch.object(budget, "list_simulations", return_value=[]),
            ):
                crop = self.client.get(url).json()["crops"][0]
            norms[jbnr] = (crop["unirrigatedYield"], crop["irrigatedYield"])
        self.assertEqual(norms, {3: (47, 59), 5: (60, None)})

    def test_organic_budget_names_the_organic_area_support_and_keeps_its_identity(self):
        fields = [
            SimpleNamespace(jbnr=5, area_ha=10, crop_rotation=[SimpleNamespace(afgrode_kode=1)])
        ]
        url = "/api/v0/farms/farm/economics/budgets"
        with (
            patch.object(budget, "list_fields", return_value=fields),
            patch.object(budget, "list_simulations", return_value=[]),
        ):
            conventional = self.client.get(url).json()
            organic = self.client.get(url, params={"farmingSystem": "Økologisk"}).json()
        basic = overrides.identifier("list", "Grundbetaling (estimat)")
        support = overrides.identifier("list", "Grundbeløb (basis)")
        label = "Økologisk arealstøtte – basis"
        self.assertEqual(
            [line["label"] for line in conventional["crops"][0]["subsidies"]],
            ["Grundbetaling (estimat)"],
        )
        subsidies = organic["crops"][0]["subsidies"]
        self.assertEqual(
            [(line["label"], line["priceId"]) for line in subsidies],
            [("Grundbetaling (estimat)", basic), (label, support)],
        )
        for prices in (organic["prices"], overrides.assumptions()["prices"]):
            self.assertEqual(next(p["label"] for p in prices if p["id"] == support), label)

    def set_support_flags(self, code=None, **flags):
        statement = update(afgroede_table).values(**flags)
        if code is not None:
            statement = statement.where(afgroede_table.c.afgroedekode == code)
        with self.sessions.begin() as session:
            session.execute(statement)
        calculator.clear_lookup_cache()

    def organic_support(self, code=1):
        detail = calculator.calculate_db(code, "Økologisk", 5, only_organic=True, itemized=True)
        lines = [
            line for line in detail["tilskud_linjer"] if line["behandling"] == "Grundbeløb (basis)"
        ]
        return [line["udgift_kr_ha"] for line in lines], detail["tilskud"]

    def test_the_organic_area_support_is_paid_on_eligible_afgroeder_only(self):
        self.assertEqual(self.organic_support(), ([500], 1500))
        eligible = dict(grundbetaling=True, landbrugsareal=True, art_4_4_c=0)
        for reason, flags in (
            ("no grundbetaling", dict(grundbetaling=False)),
            ("not landbrugsareal", dict(landbrugsareal=False)),
            ("reported under art. 4.4.c", dict(art_4_4_c=1)),
            ("art. 4.4.c as a whole", dict(art_4_4_c=2)),
        ):
            with self.subTest(reason):
                self.set_support_flags(1, **{**eligible, **flags})
                self.assertEqual(self.organic_support(), ([], 1000))
                self.assertEqual(calculator.calculate_db(1, "Konventionel", 5)["tilskud"], 1000)
        self.set_support_flags(1, **eligible)
        self.assertEqual(self.organic_support(), ([500], 1500))

    def test_the_grass_codes_registered_without_organic_support_get_none(self):
        with self.sessions.begin() as session:
            for code in (305, 306, 307):
                session.execute(
                    insert(afgroede_table).values(
                        afgroedekode=code,
                        navn=str(code),
                        udbytteenhed="hkg",
                        grundbetaling=True,
                        landbrugsareal=True,
                    )
                )
        calculator.clear_lookup_cache()
        self.assertEqual(
            [calculator._tilskud_poster(code, "Økologisk") for code in (305, 306, 307)],
            [
                ["Grundbetaling (estimat)"],
                ["Grundbetaling (estimat)"],
                ["Grundbetaling (estimat)", "Grundbeløb (basis)"],
            ],
        )

    def test_the_n_tillaeg_follows_the_chosen_ceiling_and_the_basis_support(self):
        def tillaeg(code=1, driftsform="Økologisk", **inputs):
            detail = calculator.calculate_db(code, driftsform, 5, itemized=True, **inputs)
            lines = [line for line in detail["tilskud_linjer"] if line["navn"].endswith("N-tillæg")]
            return [line["udgift_kr_ha"] for line in lines], detail["tilskud"], detail

        paid, total, detail = tillaeg(only_organic=True, oeko_n_tillaeg=True)
        self.assertEqual((paid, total), ([650], 2150))
        self.assertTrue(detail["calculation_inputs"]["oeko_n_tillaeg"])
        # The basis ceiling has no tillæg, and konventionel never gets it.
        paid, total, detail = tillaeg(only_organic=True)
        self.assertEqual((paid, total), ([], 1500))
        self.assertFalse(detail["calculation_inputs"]["oeko_n_tillaeg"])
        self.assertEqual(tillaeg(driftsform="Konventionel", oeko_n_tillaeg=True)[:2], ([], 1000))
        # Brak is paid the basis støtte, but not the tillæg; an area without the
        # basis støtte gets neither.
        self.set_support_flags(11, brak=True)
        self.assertEqual(tillaeg(11, only_organic=True, oeko_n_tillaeg=True)[:2], ([], 1500))
        self.set_support_flags(216, art_4_4_c=2)
        self.assertEqual(tillaeg(216, only_organic=True, oeko_n_tillaeg=True)[:2], ([], 1000))

    def test_a_simulation_with_the_n_tillaeg_budgets_it_as_a_subsidy(self):
        basis = ["Grundbetaling (estimat)", "Økologisk arealstøtte – basis"]
        for oeko_n_loft, subsidies in (
            (107, basis),
            (65, [*basis, "Økologisk arealstøtte – N-tillæg"]),
        ):
            with self.subTest(oeko_n_loft=oeko_n_loft):
                simulation = Simulation(
                    id="sim",
                    farm_id="farm",
                    name="Budget",
                    created_at="2026-11-04",
                    godning=GodningSettings(
                        driftsform="Økologisk", only_organic=True, oeko_n_loft=oeko_n_loft
                    ),
                )
                with (
                    patch.object(budget, "list_fields", return_value=[]),
                    patch.object(budget, "list_simulations", return_value=[simulation]),
                    patch.object(budget, "scenario_afgrodekoder", return_value={1}),
                    patch.object(budget, "_dominant_jbnr", return_value=5),
                ):
                    crop = budget.farm_budgets("farm", EMAIL, "Konventionel", "sim")["crops"][0]
                self.assertEqual([line["label"] for line in crop["subsidies"]], subsidies)

    def test_organic_economics_asks_for_the_support_flags_to_be_loaded(self):
        self.set_support_flags(grundbetaling=False, landbrugsareal=False)
        with self.assertRaisesRegex(RuntimeError, "load-afgroeder"):
            calculator.calculate_db(1, "Økologisk", 5, only_organic=True)
        self.assertEqual(calculator.calculate_db(1, "Konventionel", 5)["tilskud"], 1000)

    def test_a_driftsform_without_work_quantities_uses_its_own_flat_costs(self):
        konventionel = calculator.calculate_db(1, "Konventionel", 5)
        with self.sessions.begin() as session:
            session.execute(
                insert(dyrkningsomkostning_table).values(
                    source_order=50,
                    afgroedekode=1,
                    driftsform="Økologisk",
                    kategori="Markarbejde",
                    behandling="Såning og høst",
                    udgift_kr_ha=1200,
                )
            )
        calculator.clear_lookup_cache()
        organic = calculator.calculate_db(1, "Økologisk", 5, only_organic=True)
        self.assertEqual(organic["markarbejde"], 1200)
        self.assertEqual(calculator.calculate_db(1, "Konventionel", 5), konventionel)

    def test_the_cost_category_andet_counts_in_the_costs_and_the_db(self):
        with self.sessions.begin() as session:
            for index, (kategori, behandling, udgift) in enumerate(
                (("Markarbejde", "Såning og høst", 1200), ("Andet", "Hegn/vedligehold", 150)), 50
            ):
                session.execute(
                    insert(dyrkningsomkostning_table).values(
                        source_order=index,
                        afgroedekode=1,
                        driftsform="Økologisk",
                        kategori=kategori,
                        behandling=behandling,
                        udgift_kr_ha=udgift,
                    )
                )
        calculator.clear_lookup_cache()
        organic = calculator.calculate_db(1, "Økologisk", 5, only_organic=True)
        self.assertEqual((organic["markarbejde"], organic["andet"]), (1200, 150))
        self.assertEqual(organic["omkostninger_total"], 1350)
        self.assertAlmostEqual(
            organic["db"], organic["indtaegt"] + organic["tilskud"] - 1350, delta=1
        )
        self.assertEqual(calculator.calculate_db(1, "Konventionel", 5)["andet"], 0)

    def test_irrigation_work_only_counts_for_an_irrigated_field(self):
        # The JB1-4 sheet is the only one the crop has for a field on JB 3, and it is
        # the irrigated sheet: it carries the irrigation rows.
        with self.sessions.begin() as session:
            for index, (behandling, antal) in enumerate(
                (("Såning og høst", 1), ("Vanding pr millimeter", 100)), 60
            ):
                session.execute(
                    insert(arbejdsmaengde_table).values(
                        source_order=index,
                        afgroedekode=1,
                        driftsform="Konventionel",
                        jordbonitet="JB1-4",
                        kvalitet="",
                        kategori="Markarbejde",
                        behandling=behandling,
                        antal=antal,
                    )
                )
                session.execute(
                    insert(arbejdssats_table).values(
                        source_order=index,
                        behandling=behandling,
                        jordbonitet="JB1-4",
                        afgroedekode=None,
                        driftsform="",
                        pris_kr_per_enhed=1000 if antal == 1 else 5,
                        enhed="kr/gang" if antal == 1 else "kr/mm",
                        kilde="SEGES",
                    )
                )
        calculator.clear_lookup_cache()

        def field_work(**kwargs):
            result = calculator.calculate_db(1, "Konventionel", 3, **kwargs)
            return result["markarbejde"], [
                line["behandling"] for line in result["linjer"] if line["kategori"] == "Markarbejde"
            ]

        self.assertEqual(field_work(), (1000, ["Såning og høst"]))
        self.assertEqual(
            field_work(irrigated=True), (1500, ["Såning og høst", "Vanding pr millimeter"])
        )

    def test_the_vanding_rates_are_cross_crop_prices_that_cover_every_crop(self):
        # Every crop's irrigation rows use the shared JB1-4 rates; SEGES prices
        # the økologiske bælgsæd rows with rates of their own and spells two
        # posts in two ways. A profile sets the shared rate and, as the frontend
        # writes every variant of a price, the crop's own rate along with it.
        rates = (
            (None, "", "Vanding fast omkostning", 1400, "kr/gang"),
            (None, "", "Vanding flytning", 150, "kr/gang"),
            (None, "", "Vanding pr millimeter", 8, "kr/mm"),
            (None, "", "Vanding pr milllimeter", 8, "kr/mm"),
            (216, "Konventionel", "Vanding fast omkostninger", 1225, "kr/gang"),
            (216, "Konventionel", "Vanding flytning", 125, "kr/gang"),
        )
        work = (
            (1, "Vanding fast omkostning", 1),
            (1, "Vanding flytning", 2),
            (1, "Vanding pr milllimeter", 70),
            (216, "Vanding fast omkostninger", 1),
            (216, "Vanding flytning", 2),
            (216, "Vanding pr millimeter", 75),
        )
        with self.sessions.begin() as session:
            for index, (code, driftsform, behandling, pris, enhed) in enumerate(rates, 60):
                session.execute(
                    insert(arbejdssats_table).values(
                        source_order=index,
                        behandling=behandling,
                        jordbonitet="JB1-4",
                        afgroedekode=code,
                        driftsform=driftsform,
                        pris_kr_per_enhed=pris,
                        enhed=enhed,
                        kilde="SEGES",
                    )
                )
            for index, (code, behandling, antal) in enumerate(work, 70):
                session.execute(
                    insert(arbejdsmaengde_table).values(
                        source_order=index,
                        afgroedekode=code,
                        driftsform="Konventionel",
                        jordbonitet="JB1-4",
                        kvalitet="",
                        kategori="Markarbejde",
                        behandling=behandling,
                        antal=antal,
                    )
                )
        calculator.clear_lookup_cache()

        def rate_id(behandling, code=None, driftsform=""):
            return overrides.identifier("rate", behandling, "JB1-4", code, driftsform)

        posts = ("Vanding fast omkostning", "Vanding flytning", "Vanding pr millimeter")
        shared = {post: rate_id(post) for post in posts}
        result = budget.crop_budgets([1, 216], 5, "Konventionel", False)
        CropBudgets.model_validate(result)
        self.assertEqual(
            [
                (entry["priceId"], entry["canBeNegative"])
                for entry in result["crossCropPrices"]
                if entry["group"] == "irrigation"
            ],
            [(price_id, False) for price_id in shared.values()],
        )
        prices = {price["id"]: price for price in result["prices"]}
        self.assertEqual(
            [(prices[price_id]["label"], prices[price_id]["unit"]) for price_id in shared.values()],
            [
                ("Vanding, fast omkostning", "kr/gang pr. ha"),
                ("Vanding, flytning", "kr/gang pr. ha"),
                ("Vanding, pr. mm", "kr/mm"),
            ],
        )
        self.assertNotIn(rate_id("Vanding pr milllimeter"), prices)
        variants = {
            post: {variant["id"]: variant["value"] for variant in result["soilVariants"][price_id]}
            for post, price_id in shared.items()
        }
        self.assertEqual(
            variants,
            {
                "Vanding fast omkostning": {
                    shared["Vanding fast omkostning"]: 1400,
                    rate_id("Vanding fast omkostninger", 216, "Konventionel"): 1225,
                },
                "Vanding flytning": {
                    shared["Vanding flytning"]: 150,
                    rate_id("Vanding flytning", 216, "Konventionel"): 125,
                },
                "Vanding pr millimeter": {
                    shared["Vanding pr millimeter"]: 8,
                    rate_id("Vanding pr milllimeter"): 8,
                },
            },
        )

        def field_work(code, **kwargs):
            result = calculator.calculate_db(code, "Konventionel", 3, irrigated=True, **kwargs)
            return result["markarbejde"]

        self.assertEqual((field_work(1), field_work(216)), (1400 + 300 + 560, 1225 + 250 + 600))
        profile = {
            "Vanding fast omkostning": 1000,
            "Vanding flytning": 100,
            "Vanding pr millimeter": 5,
        }
        changes = EconomicsOverrides(
            prices={variant: profile[post] for post, group in variants.items() for variant in group}
        )
        overrides.validate_identifiers(changes)
        key = changes.cache_key()
        self.assertEqual(
            (field_work(1, economics_key=key), field_work(216, economics_key=key)),
            (1000 + 200 + 350, 1000 + 200 + 375),
        )

    def test_a_crop_correction_adds_one_line_to_that_crop_only(self):
        def calculate(afgrodekode, corrections):
            return calculator.calculate_db(
                afgrodekode,
                "Konventionel",
                5,
                itemized=True,
                economics_key=EconomicsOverrides(cropCorrections=corrections).cache_key(),
            )

        plain = calculate(1, {})
        corrected = calculate(1, {"1": 300})
        self.assertAlmostEqual(corrected["andet"], plain["andet"] - 300)
        self.assertAlmostEqual(corrected["db"], plain["db"] + 300)
        line = next(
            line for line in corrected["linjer"] if line["behandling"] == "Afgrødekorrektion"
        )
        self.assertEqual((line["kategori"], line["udgift_kr_ha"]), ("Andet", -300))
        self.assertAlmostEqual(calculate(1, {"1": -200})["db"], plain["db"] - 200)
        # Another crop's correction leaves this crop alone.
        self.assertEqual(calculate(1, {"2": 300})["db"], plain["db"])

    def test_the_straw_sold_is_the_straw_pressed_and_both_follow_the_yield(self):
        with self.sessions.begin() as session:
            session.execute(
                insert(arbejdssats_table).values(
                    source_order=2,
                    behandling="Halmpresning",
                    jordbonitet="JB5-6",
                    afgroedekode=None,
                    driftsform="",
                    pris_kr_per_enhed=0.2,
                    enhed="kr/kg",
                    kilde="SEGES",
                )
            )
            # Økologisk straw is below the konventionel halmudbytte of 1000 kg/ha.
            straw = (("Konventionel", 1000), ("Økologisk", 600))
            for index, (driftsform, kg) in enumerate(straw, 60):
                session.execute(
                    insert(arbejdsmaengde_table).values(
                        source_order=index,
                        afgroedekode=1,
                        driftsform=driftsform,
                        jordbonitet="JB5-6",
                        kvalitet="",
                        kategori="Markarbejde",
                        behandling="Halmpresning",
                        antal=kg,
                    )
                )
        calculator.clear_lookup_cache()

        for driftsform, kg in straw:
            for yield_pct in (0, 20):
                detail = calculator.calculate_db(
                    1,
                    driftsform,
                    5,
                    only_organic=driftsform == "Økologisk",
                    itemized=True,
                    economics_key=EconomicsOverrides(yieldPct={"1": yield_pct}).cache_key(),
                )
                lines = {line["behandling"]: line for line in detail["indtaegt_linjer"]}
                lines.update({line["behandling"]: line for line in detail["linjer"]})
                sold, pressed = lines["Halm"], lines["Halmpresning"]
                with self.subTest(driftsform=driftsform, yield_pct=yield_pct):
                    self.assertAlmostEqual(sold["maengde"], kg * (1 + yield_pct / 100))
                    self.assertEqual(pressed["maengde"], sold["maengde"])
                    self.assertAlmostEqual(pressed["udgift_kr_ha"], sold["maengde"] * 0.2)
                    self.assertTrue(pressed["foelger_udbytte"])

    def test_drying_per_kg_is_the_harvested_yield_unless_the_quantity_is_edited(self):
        with self.sessions.begin() as session:
            session.execute(
                insert(arbejdssats_table).values(
                    source_order=3,
                    behandling="Tørring, korn",
                    jordbonitet="JB5-6",
                    afgroedekode=None,
                    driftsform="",
                    pris_kr_per_enhed=0.1,
                    enhed="kr/kg",
                    kilde="SEGES",
                )
            )
            # The budget's own 5000 kg is below the 60 hkg the calculation harvests.
            session.execute(
                insert(arbejdsmaengde_table).values(
                    source_order=70,
                    afgroedekode=1,
                    driftsform="Konventionel",
                    jordbonitet="JB5-6",
                    kvalitet="",
                    kategori="Tørring/lagring",
                    behandling="Tørring, korn",
                    antal=5000,
                )
            )
        calculator.clear_lookup_cache()

        def drying(overrides_):
            detail = calculator.calculate_db(
                1, "Konventionel", 5, mncs=175, itemized=True, economics_key=overrides_.cache_key()
            )
            line = next(line for line in detail["linjer"] if line["behandling"] == "Tørring, korn")
            return detail, line

        for yield_pct in (0, 20):
            detail, line = drying(EconomicsOverrides(yieldPct={"1": yield_pct}))
            with self.subTest(yield_pct=yield_pct):
                self.assertAlmostEqual(line["maengde"], detail["udbytte"] * 100)
                self.assertAlmostEqual(line["maengde"], 6000 * (1 + yield_pct / 100))
                self.assertAlmostEqual(line["udgift_kr_ha"], line["maengde"] * 0.1)
                self.assertTrue(line["foelger_udbytte"])
        edited = overrides.quantity_id(
            1, "work", "Konventionel", "JB5-6", "", "Tørring/lagring", "Tørring, korn"
        )
        _, line = drying(EconomicsOverrides(quantities={edited: 4000}))
        self.assertEqual(line["maengde"], 4000)

    def test_cleaning_sorting_and_freight_per_kg_are_the_harvested_yield(self):
        posts = {"Rensning": 0.06, "Sortering af kartofler": 0.27, "Fragt": 0.05}
        with self.sessions.begin() as session:
            for index, (post, price) in enumerate(posts.items(), 10):
                session.execute(
                    insert(arbejdssats_table).values(
                        source_order=index,
                        behandling=post,
                        jordbonitet="JB5-6",
                        afgroedekode=None,
                        driftsform="",
                        pris_kr_per_enhed=price,
                        enhed="kr/kg",
                        kilde="SEGES",
                    )
                )
                session.execute(
                    insert(arbejdsmaengde_table).values(
                        source_order=index,
                        afgroedekode=1,
                        driftsform="Konventionel",
                        jordbonitet="JB5-6",
                        kvalitet="",
                        kategori="Markarbejde",
                        behandling=post,
                        antal=44000,
                    )
                )
        calculator.clear_lookup_cache()

        for yield_pct in (0, 20):
            detail = calculator.calculate_db(
                1,
                "Konventionel",
                5,
                mncs=175,
                itemized=True,
                economics_key=EconomicsOverrides(yieldPct={"1": yield_pct}).cache_key(),
            )
            lines = {line["behandling"]: line for line in detail["linjer"]}
            for post, price in posts.items():
                line = lines[post]
                with self.subTest(post=post, yield_pct=yield_pct):
                    self.assertAlmostEqual(line["maengde"], detail["udbytte"] * 100)
                    self.assertAlmostEqual(line["maengde"], 6000 * (1 + yield_pct / 100))
                    self.assertAlmostEqual(line["udgift_kr_ha"], line["maengde"] * price)
                    self.assertTrue(line["foelger_udbytte"])

    def test_a_rate_per_gang_is_priced_per_gang_pr_ha_and_counted_in_gange(self):
        crop = budget.crop_budgets([1], 5, "Konventionel", False)["crops"][0]
        ploughing = next(line for line in crop["costs"] if line["label"] == "Pløjning")
        self.assertEqual(ploughing["quantityUnit"], "gange")
        for prices in (
            budget.crop_budgets([1], 5, "Konventionel", False)["prices"],
            overrides.assumptions()["prices"],
        ):
            price = next(p for p in prices if p["id"] == ploughing["priceId"])
            self.assertEqual(price["unit"], "kr/gang pr. ha")

    def add_spisekartofler(self, *, with_culled_price):
        with self.sessions.begin() as session:
            session.execute(
                insert(afgroede_table).values(
                    afgroedekode=152, navn="Spisekartofler", udbytteenhed="hkg"
                )
            )
            session.execute(
                insert(afgroede_norm_lookup_table).values(
                    source_order=20,
                    jb_nr=5,
                    afgroedekode=152,
                    jb_gruppe="JB5-6",
                    vanding="Uvandet",
                    udbyttenorm=437,
                    n_norm=145,
                    driftsform="Konventionel",
                )
            )
            prices = (("", 150), ("Frasorterede", 13)) if with_culled_price else (("", 150),)
            for index, (kvalitet, price) in enumerate(prices, 20):
                session.execute(
                    insert(salgspris_table).values(
                        source_order=index,
                        afgroedekode=152,
                        driftsform="Konventionel",
                        kvalitet=kvalitet,
                        salgspris=price,
                        enhed="kr/hkg",
                        halm_pris_kr_kg=0,
                    )
                )
            session.execute(
                insert(arbejdsmaengde_table).values(
                    source_order=20,
                    afgroedekode=152,
                    driftsform="Konventionel",
                    jordbonitet="JB5-6",
                    kvalitet="",
                    kategori="Markarbejde",
                    behandling="Pløjning",
                    antal=1,
                )
            )
        calculator.clear_lookup_cache()

    def test_potatoes_are_sold_as_sorted_and_frasorterede_at_their_own_prices(self):
        self.add_spisekartofler(with_culled_price=True)
        culled_price_id = overrides.identifier("sale", 152, "Konventionel", "Frasorterede")

        def revenue(yield_pct=0, culled_price=None):
            prices = {} if culled_price is None else {culled_price_id: culled_price}
            detail = calculator.calculate_db(
                152,
                "Konventionel",
                5,
                mncs=145,
                itemized=True,
                economics_key=EconomicsOverrides(
                    yieldPct={"152": yield_pct}, prices=prices
                ).cache_key(),
            )
            return detail, detail["indtaegt_linjer"]

        detail, (sorted_line, culled_line) = revenue()
        self.assertEqual(
            [sorted_line["navn"], culled_line["navn"]],
            ["Sorterede kartofler", "Frasorterede kartofler"],
        )
        self.assertAlmostEqual(culled_line["maengde"], 437 * 0.151)
        self.assertAlmostEqual(sorted_line["maengde"] + culled_line["maengde"], 437)
        self.assertEqual((sorted_line["pris"], culled_line["pris"]), (150, 13))
        self.assertAlmostEqual(
            detail["indtaegt"], sorted_line["maengde"] * 150 + culled_line["maengde"] * 13, 0
        )
        self.assertAlmostEqual(detail["indtaegt"], 437 * 150 - culled_line["maengde"] * 137, 0)
        self.assertEqual((detail["frasorteret_andel"], detail["frasorteret_pris"]), (0.151, 13))

        # The culls follow the yield percentage and have a price of their own to set.
        more, (sorted_more, culled_more) = revenue(yield_pct=10)
        self.assertAlmostEqual(sorted_more["maengde"] + culled_more["maengde"], 437 * 1.1)
        self.assertTrue(sorted_more["foelger_udbytte"] and culled_more["foelger_udbytte"])
        _, (_, dearer) = revenue(culled_price=20)
        self.assertEqual(dearer["pris"], 20)
        self.assertEqual(dearer["pris_id"], culled_price_id)
        self.assertIn(culled_price_id, {price["id"] for price in overrides.assumptions()["prices"]})

        crop = budget.crop_budgets([152], 5, "Konventionel", False)
        self.assertEqual(
            [line["label"] for line in crop["crops"][0]["revenue"]],
            ["Sorterede kartofler", "Frasorterede kartofler"],
        )
        prices = {price["id"]: price["label"] for price in crop["prices"]}
        self.assertEqual(prices[culled_price_id], "Salgspris, frasorterede kartofler")

    def test_potatoes_without_a_frasorterede_price_are_sold_whole_at_the_sorted_price(self):
        self.add_spisekartofler(with_culled_price=False)
        detail = calculator.calculate_db(152, "Konventionel", 5, mncs=145, itemized=True)
        self.assertEqual([line["navn"] for line in detail["indtaegt_linjer"]], ["Udbytte"])
        self.assertEqual(detail["indtaegt"], 437 * 150)
        self.assertEqual(detail["frasorteret_andel"], 0)

    def test_an_afgroede_without_a_cost_budget_has_no_economics_unless_a_saedskifte_grows_it(self):
        # 900 has no budget, 901 has one, and 902 has none but is grown by a sædskifte.
        calculator._afgroeder_i_saedskifter.return_value = frozenset({1, 902})
        with self.sessions.begin() as session:
            for index, code in enumerate((900, 901, 902), 10):
                session.execute(
                    insert(afgroede_table).values(
                        afgroedekode=code, navn=str(code), udbytteenhed="FE/ha"
                    )
                )
                session.execute(
                    insert(afgroede_norm_lookup_table).values(
                        source_order=index,
                        jb_nr=5,
                        afgroedekode=code,
                        jb_gruppe="JB5-6",
                        vanding="Uvandet",
                        udbyttenorm=60,
                        n_norm=175,
                        driftsform="Konventionel",
                    )
                )
                session.execute(
                    insert(salgspris_table).values(
                        source_order=index,
                        afgroedekode=code,
                        driftsform="Konventionel",
                        kvalitet="",
                        salgspris=100,
                        enhed="kr/FE",
                        halm_pris_kr_kg=0,
                    )
                )
            session.execute(
                insert(dyrkningsomkostning_table).values(
                    source_order=60,
                    afgroedekode=901,
                    driftsform="Konventionel",
                    kategori="Markarbejde",
                    behandling="Slæt",
                    udgift_kr_ha=800,
                )
            )
        calculator.clear_lookup_cache()
        without = calculator.calculate_db(900, "Konventionel", 5)
        self.assertTrue(without["economics_missing"])
        self.assertEqual(
            [without[key] for key in ("indtaegt", "tilskud", "omkostninger_total", "db")],
            [0, 0, 0, 0],
        )
        with_budget = calculator.calculate_db(901, "Konventionel", 5)
        self.assertFalse(with_budget["economics_missing"])
        self.assertEqual(with_budget["markarbejde"], 800)
        self.assertNotEqual(with_budget["db"], 0)
        grown = calculator.calculate_db(902, "Konventionel", 5)
        self.assertFalse(grown["economics_missing"])
        self.assertNotEqual(grown["db"], 0)
        self.assertFalse(calculator.calculate_db(1, "Konventionel", 5)["economics_missing"])
        crops = budget.crop_budgets([1, 900, 901, 902], 5, "Konventionel", False)["crops"]
        self.assertEqual([crop["cropCode"] for crop in crops], [1, 901, 902])

    def test_the_husdyrgoedning_prices_are_there_on_both_driftsformer_and_can_be_set(self):
        spreading = overrides.identifier("list", "Gylleudbringning, slæbeslanger")
        purchase = overrides.identifier("list", "Husdyrgødning, køb")
        for system, only_organic in (("Konventionel", False), ("Økologisk", True)):
            with self.subTest(system=system):
                result = budget.crop_budgets([1], 5, system, only_organic)
                CropBudgets.model_validate(result)
                self.assertEqual(
                    (result["manureSpreadingPriceId"], result["manurePurchasePriceId"]),
                    (spreading, purchase),
                )
                prices = {price["id"]: price for price in result["prices"]}
                self.assertEqual(
                    [(prices[key]["unit"], prices[key]["value"]) for key in (spreading, purchase)],
                    [("kr/ton", 24), ("kr/ton", 0)],
                )
        # Set like any other price, and used once a simulation spreads husdyrgødning.
        changes = EconomicsOverrides(prices={spreading: 30, purchase: 15})
        overrides.validate_identifiers(changes)
        result = calculator.calculate_db(
            1,
            "Økologisk",
            5,
            mncs=120,
            org_mineral_n_applied=120,
            only_organic=True,
            husdyrgodning_ton_pr_ha=10,
            economics_key=changes.cache_key(),
        )
        self.assertEqual(result["goedning"], 10 * 30 + 10 * 15)

    def test_the_cross_crop_prices_are_listed_and_priced_by_a_profile(self):
        posts = (
            ("Efterafgrøde, udsæd", 280),
            ("Efterafgrøde, etablering", 260),
            ("Tidlig såning, udsæd", -150),
            ("Tidlig såning, etablering", 450),
            ("Præcisionsjordbrug", 50),
            ("Efterafgrøde, frøgræs, udsæd", 0),
            ("Udlæg, udsæd", 400),
        )
        with self.sessions.begin() as session:
            for index, (post, price) in enumerate(posts, 20):
                session.execute(
                    insert(prisliste_table).values(
                        source_order=index,
                        post=post,
                        kategori="Efterafgrøde/udlæg",
                        type="Omkostning",
                        pris=price,
                        enhed="ha",
                    )
                )
        calculator.clear_lookup_cache()
        ids = {post: overrides.identifier("list", post) for post, _ in posts}
        for system, only_organic in (("Konventionel", False), ("Økologisk", True)):
            with self.subTest(system=system):
                result = budget.crop_budgets([1], 5, system, only_organic)
                CropBudgets.model_validate(result)
                listed = [
                    (entry["priceId"], entry["group"], entry["canBeNegative"])
                    for entry in result["crossCropPrices"]
                ]
                # A post the price list lacks is left out, and so are the grass
                # seed and udlæg posts.
                self.assertEqual(
                    listed,
                    [
                        (ids["Efterafgrøde, udsæd"], "catchCrops", False),
                        (ids["Efterafgrøde, etablering"], "catchCrops", False),
                        (ids["Tidlig såning, udsæd"], "catchCrops", True),
                        (ids["Tidlig såning, etablering"], "catchCrops", True),
                        (ids["Præcisionsjordbrug"], "fieldWork", False),
                        (
                            overrides.identifier("list", "Handelsgødning, udbringning"),
                            "fertiliser",
                            False,
                        ),
                        (
                            overrides.identifier("list", "Gylleudbringning, slæbeslanger"),
                            "fertiliser",
                            False,
                        ),
                        (
                            overrides.identifier("list", "Husdyrgødning, køb"),
                            "fertiliser",
                            False,
                        ),
                    ],
                )
                prices = {price["id"]: price for price in result["prices"]}
                self.assertEqual(
                    [prices[price_id]["label"] for price_id, _, _ in listed[-3:]],
                    [
                        "Udbringning, handelsgødning",
                        "Udbringning, husdyrgødning",
                        "Husdyrgødning, køb",
                    ],
                )
                self.assertEqual(prices[ids["Tidlig såning, udsæd"]]["value"], -150)

        changes = EconomicsOverrides(
            prices={ids["Efterafgrøde, udsæd"]: 300, ids["Tidlig såning, udsæd"]: -200}
        )
        overrides.validate_identifiers(changes)

        def seed(udlaeg_kode):
            return calculator.calculate_db(
                1, "Konventionel", 5, udlaeg_kode=udlaeg_kode, economics_key=changes.cache_key()
            )["udsaed"]

        self.assertEqual((seed(968) - seed(None), seed(9683) - seed(None)), (300, -200))

    def test_every_efterafgroede_type_costs_what_the_pligtige_efterafgroede_does(self):
        # SGAV's skema allows only 953/954 after majs, so a majs position cannot
        # hold 968; its efterafgrøde must cost the same whichever type it is.
        posts = (
            ("Efterafgrøde, udsæd", 280),
            ("Efterafgrøde, etablering", 260),
            ("Efterafgrøde, majshelsæd, udsæd", 200),
            ("Efterafgrøde, majshelsæd, etablering", 250),
        )
        with self.sessions.begin() as session:
            for index, (post, price) in enumerate(posts, 20):
                session.execute(
                    insert(prisliste_table).values(
                        source_order=index,
                        post=post,
                        kategori="Efterafgrøde/udlæg",
                        type="Omkostning",
                        pris=price,
                        enhed="ha",
                    )
                )
        calculator.clear_lookup_cache()

        def costs(crop, udlaeg_kode):
            result = calculator.calculate_db(crop, "Konventionel", 5, udlaeg_kode=udlaeg_kode)
            return result["udsaed"], result["markarbejde"], result["db"]

        for crop, seed, sowing in ((1, 280, 260), (216, 200, 250)):
            bare_seed, bare_work, bare_db = costs(crop, None)
            expected = (bare_seed + seed, bare_work + sowing, bare_db - seed - sowing)
            for udlaeg_kode in (950, 951, 952, 953, 954, 968, 970):
                with self.subTest(crop=crop, udlaeg_kode=udlaeg_kode):
                    self.assertEqual(costs(crop, udlaeg_kode), expected)

    def test_undersown_grass_adds_no_seed_or_sowing_of_its_own(self):
        # The grass or grass seed crop that undersown grass establishes has the
        # seed in its own budget, so the price list's udlæg posts are not charged.
        posts = (("Udlæg, udsæd", 400), ("Udlæg, etablering", 150))
        with self.sessions.begin() as session:
            for index, (post, price) in enumerate(posts, 20):
                session.execute(
                    insert(prisliste_table).values(
                        source_order=index,
                        post=post,
                        kategori="Efterafgrøde/udlæg",
                        type="Omkostning",
                        pris=price,
                        enhed="ha",
                    )
                )
        calculator.clear_lookup_cache()

        def costs(udlaeg_kode):
            result = calculator.calculate_db(1, "Konventionel", 5, udlaeg_kode=udlaeg_kode)
            return result["udsaed"], result["markarbejde"], result["db"]

        for udlaeg_kode in (*range(960, 967), 2000):
            with self.subTest(udlaeg_kode=udlaeg_kode):
                self.assertEqual(costs(udlaeg_kode), costs(None))

    def test_farm_budgets_require_membership_and_a_soil_type(self):
        self.assertIsNone(budget.farm_budgets("farm", OTHER, "Konventionel"))
        self.assertEqual(
            budget.farm_budgets("farm", EMAIL, "Økologisk"),
            dict(jbNr=None, farmingSystem="Økologisk", prices=[], crops=[], soilVariants={}),
        )

    def test_crop_budgets_name_each_work_rate_and_quantity_on_every_soil_group(self):
        sand_rate = overrides.identifier("rate", "Pløjning", "JB1-3", None, "")
        sand_work = overrides.quantity_id(
            1, "work", "Konventionel", "JB1-3", "", "Markarbejde", "Pløjning"
        )
        with self.sessions.begin() as session:
            session.execute(
                insert(arbejdssats_table).values(
                    source_order=2,
                    behandling="Pløjning",
                    jordbonitet="JB1-3",
                    afgroedekode=None,
                    driftsform="",
                    pris_kr_per_enhed=80,
                    enhed="kr/gang",
                )
            )
            session.execute(
                insert(arbejdsmaengde_table).values(
                    source_order=4,
                    afgroedekode=1,
                    driftsform="Konventionel",
                    jordbonitet="JB1-3",
                    kvalitet="",
                    kategori="Markarbejde",
                    behandling="Pløjning",
                    antal=3,
                )
            )
        rates = [dict(id=sand_rate, value=80), dict(id=RATE, value=100)]
        variants = budget.crop_budgets([1, 11], 5, "Konventionel", False)["soilVariants"]
        self.assertEqual(variants[RATE], rates)
        self.assertEqual(variants[WORK], [dict(id=sand_work, value=3), dict(id=WORK, value=2)])
        self.assertNotIn(SALE, variants)
        self.assertNotIn(sand_rate, variants)
        work_11 = overrides.quantity_id(
            11, "work", "Konventionel", "JB5-6", "", "Markarbejde", "Pløjning"
        )
        self.assertNotIn(work_11, variants)
        self.assertEqual(
            budget.crop_budgets([1], 3, "Konventionel", False)["soilVariants"][sand_rate],
            rates,
        )

    def test_module_edits_and_selection_never_dispatch(self):
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        self.assertEqual(selected.revision, 1)
        self.assertEqual(selected.economics_snapshot.source_id, "standard")
        economics_store.update_module(
            module.id,
            UpdateEconomicsModuleRequest(expectedRevision=0, prices=None, name="Changed"),
            EMAIL,
        )
        view = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        self.assertEqual(view["status"], "done")
        self.assertIsNotNone(view["data"])
        self.queue.send_message.assert_not_called()

    def test_creation_and_optimization_keep_captured_economics_snapshot(self):
        module = self.module(prices={SALE: 150})
        created = simulation_settings_store.create(
            "farm", CreateSimulationRequest(name="frozen", economics_module_id=module.id), EMAIL
        )
        economics_store.update_module(
            module.id,
            UpdateEconomicsModuleRequest(expected_revision=0, overrides={"prices": {SALE: 200}}),
            EMAIL,
        )
        self.assertEqual(created.economics_snapshot.overrides.prices[SALE], 150)
        accepted = optimization_jobs.submit(
            "farm",
            created.id,
            EMAIL,
            "optimize",
            OptimizeSimulationRequest(expected_revision=0, run_id=uuid4()),
        )
        with self.sessions() as session:
            parameters = session.execute(
                select(runs.c.parameters).where(runs.c.run_id == accepted.run_id)
            ).scalar_one()
        self.assertEqual(
            parameters["simulation_settings"]["economics_snapshot"]["overrides"]["prices"][SALE],
            150,
        )

    def test_manual_recalculation_preserves_choices_and_freezes_inputs(self):
        self.install_calculation_inputs()
        run = self.submit()
        optimizer_worker.execute("sim", run.run_id, CONTEXT)
        before = repository.list_simulation_fields("farm", "sim", EMAIL)
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        queued, request, envelope = self.submit_recalculation(selected.revision)
        repeated = jobs.submit("farm", "sim", request, EMAIL)
        self.assertEqual(repeated.revision, queued.revision)
        self.assertEqual(self.queue.send_message.call_count, 1)  # optimization only
        economics_store.update_module(
            module.id,
            UpdateEconomicsModuleRequest(
                expectedRevision=0, overrides=EconomicsOverrides(prices={SALE: 200})
            ),
            EMAIL,
        )
        economics_worker.execute(envelope, CONTEXT)
        result = repository.get_simulation("farm", "sim", EMAIL)
        self.assertEqual(result.creation_status, "done")
        self.assertEqual(result.result.status, "outdated")
        self.assertEqual(result.economics_snapshot.overrides.prices[SALE], 150)
        self.assertEqual(self.result().economics_snapshot.source_id, "standard")
        after = repository.list_simulation_fields("farm", "sim", EMAIL)
        for old, new in zip(before, after, strict=True):
            self.assertEqual(old.id, new.id)
            self.assertEqual(old.rotation_id, new.rotation_id)
            self.assertEqual(old.leaching, new.leaching)
            self.assertGreater(new.db2, old.db2)
            detail = repository.get_simulation_field_candidate_detail("farm", "sim", new.id, EMAIL)
            self.assertEqual(detail.years[0].db_detail["salgspris"], 150)
        economics_worker.execute(envelope, CONTEXT)  # duplicate delivery is a no-op
        self.assertEqual(repository.get_simulation("farm", "sim", EMAIL).revision, result.revision)
        run = self.submit(self.request(revision=result.revision))
        optimizer_worker.execute("sim", run.run_id, CONTEXT)
        self.assertEqual(self.result().status, "completed")

    def test_recalculation_prices_the_pick_of_a_field_changed_since_the_run(self):
        self.install_calculation_inputs()
        run = self.submit()
        optimizer_worker.execute("sim", run.run_id, CONTEXT)
        picks = self.result().selected_candidates
        before = {field.id: field.db2 for field in self.result().response.fields}
        with self.sessions.begin() as session:
            fields = session.execute(select(setups.c.fields)).scalar_one()
            raw = session.execute(
                select(caches.c.data).where(caches.c.field_id == "field-b")
            ).scalar_one()
            other = next(
                value
                for value in map(RotationCandidateEvaluation.model_validate, raw["candidates"])
                if value.ref != picks["field-b"].ref
            )
            # The field has been locked to another rotation since the optimization.
            fields["field-b"].update(
                allowed_rotation_ids=[other.ref.to_id()],
                fixed_candidate=other.model_dump(mode="json"),
                fixed=dict(
                    rotation_id=other.ref.to_id(),
                    crop_rotation=[y.year.model_dump(mode="json") for y in other.years],
                    db2=other.avg_db_kr_ha * 2,
                    fen=120,
                    n_load=10,
                    leaching=20,
                ),
            )
            session.execute(update(setups).values(fields=fields))
        selected = self.select_module(self.module(prices={SALE: 150}))
        _, _, envelope = self.submit_recalculation(selected.revision)
        economics_worker.execute(envelope, CONTEXT)
        with self.sessions() as session:
            fields = session.execute(select(setups.c.fields)).scalar_one()
        # The changed field has a priced copy of the pick it was changed from, besides its
        # chosen rotation. The other field is still on its pick, which is priced once.
        priced = {
            (field_id, name): RotationCandidateEvaluation.model_validate(setup[name])
            for field_id, setup in fields.items()
            for name in ("economics_candidate", "economics_pick")
            if name in setup
        }
        copy = priced["field-b", "economics_pick"]
        self.assertEqual(copy.ref, picks["field-b"].ref)
        self.assertEqual(priced["field-b", "economics_candidate"].ref, other.ref)
        self.assertEqual(copy.years[0].db_detail["salgspris"], 150)
        self.assertNotIn(("field-a", "economics_pick"), priced)
        self.assertEqual(priced["field-a", "economics_candidate"].ref, picks["field-a"].ref)
        # The saved result keeps both fields on the optimizer's picks, valued by the profile.
        saved = read_model_store.get_simulation_view("farm", "sim", EMAIL)["data"]["saved_result"]
        shown = {field["id"]: field for field in saved["response"]["fields"]}
        self.assertEqual(shown["field-b"]["rotation_id"], picks["field-b"].ref.to_id())
        self.assertEqual(shown["field-b"]["db2"], copy.avg_db_kr_ha * shown["field-b"]["area_ha"])
        for field_id, value in shown.items():
            self.assertGreater(value["db2"], before[field_id])
        self.assertEqual(
            saved["economics_statement"]["db"], sum(value["db2"] for value in shown.values())
        )

    def test_failed_retry_keeps_captured_snapshot_after_module_deletion(self):
        self.install_calculation_inputs()
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        queued, _, envelope = self.submit_recalculation(selected.revision)
        with patch.object(economics_worker, "_execute", side_effect=ValueError("failed")):
            with self.assertRaises(CalculationFailedError):
                economics_worker.execute(envelope, CONTEXT)
            economics_worker.execute(envelope, CONTEXT)
        economics_store.delete_module(module.id, EMAIL)
        retried = jobs.retry("farm", "sim", EMAIL)
        self.assertGreater(retried.revision, queued.revision)
        economics_worker.execute(envelope, CONTEXT)  # stale delivery cannot publish
        simulation = repository.get_simulation("farm", "sim", EMAIL)
        self.assertEqual(simulation.creation_status, "done")
        self.assertEqual(simulation.economics_snapshot.source_id, module.id)

    def test_farm_editor_can_use_frozen_values_after_module_deletion(self):
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        _, _, envelope = self.submit_recalculation(selected.revision)
        economics_worker.execute(envelope, CONTEXT)
        economics_store.delete_module(module.id, EMAIL)
        with self.sessions.begin() as session:
            session.execute(insert(farm_member_table).values(farm_id="farm", email=OTHER))
        simulation = repository.get_simulation("farm", "sim", OTHER)
        request = RecalculateEconomicsRequest(
            expectedRevision=simulation.revision, requestId=uuid4(), refreshFromModule=False
        )

        refreshed = jobs.submit("farm", "sim", request, OTHER)

        self.assertEqual(refreshed.economics_snapshot.overrides.prices[SALE], 150)

    def test_farm_editor_can_refresh_from_inherited_module(self):
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        with self.sessions.begin() as session:
            session.execute(insert(farm_member_table).values(farm_id="farm", email=OTHER))
        request = RecalculateEconomicsRequest(expectedRevision=selected.revision, requestId=uuid4())

        refreshed = jobs.submit("farm", "sim", request, OTHER)

        self.assertEqual(refreshed.economics_snapshot.overrides.prices[SALE], 150)

    def test_deleting_a_module_selects_standard_on_every_farm_and_keeps_the_applied_figures(self):
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        _, _, envelope = self.submit_recalculation(selected.revision)
        economics_worker.execute(envelope, CONTEXT)
        kept = self.module()
        other = Simulation(
            id="other-sim",
            farm_id="other-farm",
            name="other",
            created_at="2026-10-06",
            economics_module_id=module.id,
        )
        with self.sessions.begin() as session:
            membership.modules.add(session, module.id, EMAIL, OTHER, "editor")
            session.execute(
                insert(farm_table).values(
                    id="other-farm",
                    data={"id": "other-farm", "name": "Other", "owner_name": "Other owner"},
                )
            )
            session.execute(insert(farm_member_table).values(farm_id="other-farm", email=OTHER))
            for simulation in (
                other,
                other.model_copy(update={"id": "kept-sim", "economics_module_id": kept.id}),
            ):
                session.execute(
                    insert(setups).values(
                        id=simulation.id,
                        farm_id="other-farm",
                        data=simulation.model_dump(mode="json", exclude={"optimization_settings"}),
                    )
                )
        before = repository.get_simulation("farm", "sim", EMAIL)
        economics_store.delete_module(module.id, OTHER)
        after = repository.get_simulation("farm", "sim", EMAIL)
        self.assertEqual(after.economics_module_id, "standard")
        self.assertEqual(after.economics_snapshot, before.economics_snapshot)
        self.assertGreater(after.revision, before.revision)
        self.assertEqual(self.result().status, "outdated")
        with self.sessions() as session:
            stored = {
                row.id: (row.data["economics_module_id"], row.revision)
                for row in session.execute(
                    select(setups.c.id, setups.c.data, setups.c.revision).where(
                        setups.c.farm_id == "other-farm"
                    )
                )
            }
        self.assertEqual(stored, {"other-sim": ("standard", 1), "kept-sim": (kept.id, 0)})

    def test_deleting_a_module_waits_for_simulations_being_calculated(self):
        for table, column, busy, idle in (
            (setups, "creation_status", "queued", "done"),
            (setups, "creation_status", "running", "done"),
            (runs, "status", "queued", None),
            (runs, "status", "in_progress", None),
        ):
            with self.subTest(column=column, busy=busy):
                module = self.module()
                self.select_module(module, repository.get_simulation("farm", "sim", EMAIL).revision)
                with self.sessions.begin() as session:
                    if table is runs:
                        session.execute(
                            insert(runs).values(simulation_id="sim", run_id="run", status=busy)
                        )
                    else:
                        session.execute(
                            update(setups).where(setups.c.id == "sim").values({column: busy})
                        )
                with self.assertRaises(EconomicsConflictError):
                    economics_store.delete_module(module.id, EMAIL)
                self.assertEqual(economics_store.get_module(module.id, EMAIL).id, module.id)
                with self.sessions.begin() as session:
                    if table is runs:
                        session.execute(runs.delete().where(runs.c.simulation_id == "sim"))
                    else:
                        session.execute(
                            update(setups).where(setups.c.id == "sim").values({column: idle})
                        )

    def test_a_failed_creation_does_not_block_deleting_its_module(self):
        module = self.module()
        self.select_module(module)
        with self.sessions.begin() as session:
            session.execute(
                update(setups).where(setups.c.id == "sim").values(creation_status="failed")
            )
        economics_store.delete_module(module.id, EMAIL)
        self.assertEqual(
            repository.get_simulation("farm", "sim", EMAIL).economics_module_id, "standard"
        )

    def test_duplicate_reservations_before_publication_dispatch_once(self):
        module = self.module()
        selected = self.select_module(module)
        request = RecalculateEconomicsRequest(expectedRevision=selected.revision, requestId=uuid4())
        first, job = recalc_store.submit("farm", "sim", request, EMAIL)
        repeated, other_job = recalc_store.submit("farm", "sim", request, EMAIL)
        self.assertEqual(first, repeated)
        self.assertIsNotNone(job)
        self.assertIsNone(other_job)

    def test_partial_attempt_hidden_and_retry_does_not_compound_yield(self):
        self.install_calculation_inputs()
        optimization = self.submit()
        optimizer_worker.execute("sim", optimization.run_id, CONTEXT)
        module = self.module(yieldPct={"1": 20})
        selected = self.select_module(module)
        _, _, envelope = self.submit_recalculation(selected.revision)
        original = economics_worker.recalculate_candidate
        calls = 0

        def fail_after_first_field(*args):
            nonlocal calls
            calls += 1
            if calls == 2:
                raise RuntimeError("partial failure")
            return original(*args)

        with patch.object(
            economics_worker, "recalculate_candidate", side_effect=fail_after_first_field
        ):
            with self.assertRaises(CalculationFailedError):
                economics_worker.execute(envelope, CONTEXT)
        view = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        self.assertIsNone(view["data"])
        jobs.retry("farm", "sim", EMAIL)
        with self.sessions() as session:
            rows = session.execute(select(caches.c.data)).scalars().all()
        for row in rows:
            for candidate in row["candidates"]:
                self.assertEqual(candidate["years"][0]["db_detail"]["udbytte"], 60)

    def test_cached_baseline_and_locked_fields_recalculate_fen(self):
        with self.sessions.begin() as session:
            row = session.execute(select(setups).where(setups.c.id == "sim")).one()
            fields = row.fields
            for index, (field_id, setup) in enumerate(fields.items()):
                raw = session.execute(
                    select(caches.c.data).where(caches.c.field_id == field_id)
                ).scalar_one()
                candidate = raw["candidates"][0]
                for year in candidate["years"]:
                    year["year"]["afgrode_kode"] = 216
                    year["db_detail"] = calculator.calculate_db(216, "Konventionel", 5, mncs=175)
                    year["db_kr_ha"] = year["db_detail"]["db"]
                candidate["avg_db_kr_ha"] = candidate["years"][0]["db_kr_ha"]
                candidate["avg_fen"] = 60
                if index == 0:
                    setup["baseline_candidate"] = candidate
                else:
                    full = RotationCandidateEvaluation.model_validate(candidate)
                    setup["allowed_rotation_ids"] = [full.ref.to_id()]
                    setup["fixed_candidate"] = candidate
                    setup["fixed"] = dict(
                        rotation_id=full.ref.to_id(),
                        crop_rotation=[y.year.model_dump(mode="json") for y in full.years],
                        db2=full.avg_db_kr_ha * 2,
                        fen=120,
                        n_load=10,
                        leaching=20,
                    )
            session.execute(update(setups).where(setups.c.id == "sim").values(fields=fields))
        module = self.module(yieldPct={"216": 20})
        selected = self.select_module(module)
        _, _, envelope = self.submit_recalculation(selected.revision)
        economics_worker.execute(envelope, CONTEXT)
        for field in repository.list_simulation_fields("farm", "sim", EMAIL):
            self.assertEqual(field.fen, 144)
        self.assertEqual(repository.get_simulation("farm", "sim", EMAIL).creation_status, "done")

    def test_failed_recalculation_can_be_replaced_with_new_explicit_inputs(self):
        self.install_calculation_inputs()
        module = self.module(prices={SALE: 150})
        selected = self.select_module(module)
        queued, _, envelope = self.submit_recalculation(selected.revision)
        with patch.object(economics_worker, "_execute", side_effect=ValueError("bad inputs")):
            with self.assertRaises(CalculationFailedError):
                economics_worker.execute(envelope, CONTEXT)
        economics_store.update_module(
            module.id,
            UpdateEconomicsModuleRequest(
                expectedRevision=0, overrides=EconomicsOverrides(prices={SALE: 200})
            ),
            EMAIL,
        )
        count = self.queue.send_message.call_count
        standard = recalc_store.select_module(
            "farm",
            "sim",
            SelectEconomicsRequest(expectedRevision=queued.revision, economicsModuleId="standard"),
            EMAIL,
        )
        self.assertEqual(self.queue.send_message.call_count, count)
        _, _, replacement = self.submit_recalculation(standard.revision)
        economics_worker.execute(replacement, CONTEXT)
        self.assertEqual(repository.get_simulation("farm", "sim", EMAIL).creation_status, "done")
        self.assertEqual(
            repository.get_simulation("farm", "sim", EMAIL).economics_snapshot.source_id, "standard"
        )

    def test_economic_fertilizer_quantity_does_not_change_zero_physical_allocation(self):
        key = overrides.quantity_id(1, "fertiliser", "mineralN")
        result = calculator.calculate_db(
            1,
            "Konventionel",
            5,
            mncs=0,
            only_organic=True,
            economics_key=EconomicsOverrides(quantities={key: 10}).cache_key(),
        )
        self.assertEqual(result["goedning"], 100)
        self.assertEqual(result["mncs"], 0)

    def test_migration_round_trip(self):
        with self.engine.begin() as connection:
            connection.execute(economics_module_member_table.delete())
            connection.execute(economics_module_table.delete())
            economics_module_member_table.drop(connection)
            economics_module_table.drop(connection)
            path = (
                Path(__file__).parents[1]
                / "database/migrations/versions/20261013_0001_economics_modules.py"
            )
            spec = importlib.util.spec_from_file_location("economics_migration", path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            with Operations.context(MigrationContext.configure(connection)):
                module.upgrade()
                module.downgrade()
                module.upgrade()
        self.assertEqual(self.module().revision, 0)

    def test_units_and_sources_migration_round_trip(self):
        path = (
            Path(__file__).parents[1]
            / "database/migrations/versions/20261015_0001_economics_units_and_sources.py"
        )
        spec = importlib.util.spec_from_file_location("units_migration", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        with self.engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)) as operations:
                for table, column in module.COLUMNS:
                    operations.drop_column(table, column)
                module.upgrade()
                module.downgrade()
                module.upgrade()
        rate = next(price for price in overrides.assumptions()["prices"] if price["id"] == RATE)
        self.assertEqual((rate["unit"], rate["source"]), ("kr/enhed", None))
