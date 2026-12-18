"""View parity, bounded reads, and revision-safe queued preparation."""

import importlib.util
import json
import os
import unittest
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from pathlib import Path
from threading import Barrier
from types import SimpleNamespace
from unittest.mock import patch

from alembic.migration import MigrationContext
from alembic.operations import Operations
from fastapi.testclient import TestClient
from legacy_candidates import caches
from psycopg.types.json import Jsonb
from sqlalchemy import delete, event, inspect, null, select, update
from test_optimizer_lifecycle import CONTEXT, EMAIL, DatabaseTests, candidate, field

from app import main
from app.auth import AuthenticatedUser, current_user
from app.data import optimization_store, read_model_store, repository, simulation_store
from app.data.db import farm_read_model_table as farm_views
from app.data.db import farm_table, field_table
from app.data.db import field_historical_detail_table as details
from app.data.db import optimization_run_table as runs
from app.data.db import simulation_read_model_table as views
from app.data.db import simulation_result_table as results
from app.data.db import simulation_table as setups
from app.domain.economics import STANDARD_NAME, EconomicsSnapshot
from app.domain.field import CreateFieldRequest, UpdateFieldRequest
from app.domain.read_model import (
    FarmView,
    ReadModelNotReadyError,
    SimulationView,
    preparation_job,
)
from app.domain.rotation_candidate import RotationCandidateRef
from app.services import preparation_jobs, read_models
from app.services import preparation_runner as read_model_worker
from app.services.calculation import CalculationFailedError
from app.services.optimization.crop_area_ranges import crop_area_ranges
from app.services.scenario.rotations import compute_yearly_summary
from optimizer import worker as optimizer_worker


def rich_candidate(variant="1"):
    value = candidate(200, variant)
    value.active_len = 8
    for index, year in enumerate(value.years):
        year.year.afgrode_kode = 252 if index % 2 == 0 else 1
        year.db_detail = {
            "udbytteenhed": "FE/ha" if index % 2 == 0 else "hkg/ha",
            "udbytte": 125,
            "huge_report": "x" * 1000,
        }
        year.leaching_detail = {"W": 1, "EEA": 1, "huge_report": "x" * 1000}
        year.husdyrgodning_ton_pr_ha = 4
        year.tildelt_husdyrgodning_udnyttet_kgn_ha = 20
    return value


def large_metadata():
    metadata = []
    for variant in range(181):
        value = read_models.candidate_metadata(rich_candidate())
        value["ref"] = RotationCandidateRef(
            saedskiftevariant="1", variant=str(variant + 1), n_norm_pct="100"
        ).model_dump(mode="json")
        metadata.append(value)
    return metadata


def load_migration(filename):
    path = Path(__file__).parents[1] / "database/migrations/versions" / filename
    spec = importlib.util.spec_from_file_location(filename.removesuffix(".py"), path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    return migration


class ProjectionTests(unittest.TestCase):
    def test_compact_metadata_matches_full_area_bounds_and_lock_fallbacks(self):
        for active_len in (0, 1, 2, 3, 8):
            first, second = rich_candidate(), rich_candidate("2")
            first.active_len = active_len
            second.years[0].year.afgrode_kode = 11
            candidates = [first, second]
            compact = [read_models.compact_candidate_metadata(value) for value in candidates]
            for allowed in ([], [first.ref.to_id()], [second.ref.to_id()], ["1:missing:100"]):
                for rotation_id in (None, first.ref.to_id(), second.ref.to_id()):
                    with self.subTest(length=active_len, allowed=allowed, selected=rotation_id):
                        value = field().model_copy(
                            update={"allowed_rotation_ids": allowed, "rotation_id": rotation_id}
                        )
                        expected = crop_area_ranges([value], {value.id: candidates})
                        self.assertEqual(
                            read_models.field_contribution(value, compact),
                            [vars(bounds) for bounds in expected],
                        )
            value = field().model_copy(
                update={"allowed_rotation_ids": [second.ref.to_id(), first.ref.to_id()]}
            )
            self.assertEqual(
                read_models.field_contribution(value, compact),
                [vars(bounds) for bounds in crop_area_ranges([value], {value.id: candidates})],
            )
        self.assertEqual(read_models.field_contribution(field(), []), [])

    def test_shared_sets_preserve_order_and_distinguish_different_sequences(self):
        first, second = rich_candidate(), rich_candidate("2")
        builder = read_models.PreparedMetadata()
        builder.add_field("first", [first, second], {})
        builder.add_field("same", [first, second], {})
        changed = first.model_copy(deep=True)
        changed.years[0].year.afgrode_kode = 11
        builder.add_field("different", [changed, second], {})
        builder.add_field("reordered", [second, first], {})
        builder.add_field("empty", [], {})
        builder.add_field("also-empty", [], {})
        indices = {key: value["base_set"] for key, value in builder.data["fields"].items()}
        self.assertEqual(
            indices,
            {"first": 0, "same": 0, "different": 1, "reordered": 2, "empty": 3, "also-empty": 3},
        )
        self.assertEqual(len(builder.data["candidate_sets"]), 4)

        first.active_len = 1
        changed = first.model_copy(deep=True)
        changed.years[1].year.afgrode_kode = 11
        builder.add_field("permanent", [first], {})
        builder.add_field("same-active-cycle", [changed], {})
        self.assertEqual(
            builder.data["fields"]["permanent"]["base_set"],
            builder.data["fields"]["same-active-cycle"]["base_set"],
        )

    def test_compact_overlays_preserve_precedence_without_mutating_base_sets(self):
        original = rich_candidate()
        overlays = {}
        for name, code in (("manual", 11), ("selected", 3), ("fixed", 252)):
            value = original.model_copy(deep=True)
            value.years[0].year.afgrode_kode = code
            overlays[name] = value
        builder = read_models.PreparedMetadata()
        builder.add_field("field", [original], overlays)
        entry = builder.data["fields"]["field"]
        before = deepcopy(builder.data["candidate_sets"])
        effective = read_models.overlay_metadata(
            read_models.prepared_base(builder.data, entry),
            [entry["overlays"][name] for name in ("manual", "selected", "fixed")],
        )
        self.assertEqual(effective, [read_models.compact_candidate_metadata(overlays["fixed"])])
        self.assertEqual(builder.data["candidate_sets"], before)

    def test_incremental_catalog_preserves_names_first_match_and_modified_filtering(self):
        first = rich_candidate()
        for year in first.years:
            year.year.afgrode_navn = "Græs" if year.year.afgrode_kode == 252 else "Byg"
        duplicate = first.model_copy(deep=True)
        duplicate.ref.n_norm_pct = "80"
        duplicate.years[0].year.afgrode_navn = "Ignored duplicate"
        modified = rich_candidate("manual").model_copy(update={"base_ref": first.ref})
        catalog = read_models.RotationCatalog()
        catalog.add(
            [read_models.candidate_metadata(first), read_models.candidate_metadata(modified)]
        )
        catalog.add([read_models.candidate_metadata(duplicate)])
        for variant in ("2", "3"):
            brak = rich_candidate()
            brak.ref.saedskiftevariant = variant
            for year in brak.years:
                year.year.afgrode_navn = "Brak"
            catalog.add([read_models.candidate_metadata(brak)])
        with (
            patch.object(
                read_models.saedskifte_kategorier, "list_kategorier", return_value=["Test"]
            ),
            patch.object(
                read_models.saedskifte_kategorier,
                "kategorier_for_saedskifte",
                side_effect=lambda variant: ["Test"] if variant == "1" else ["A", "B"],
            ),
        ):
            self.assertEqual(
                catalog.build(),
                [
                    {
                        "kategori": "Brak",
                        "saedskifter": [
                            {
                                "saedskiftevariant": "2",
                                "variant": "1",
                                "crop_sequence": ["Brak"] * 8,
                                "active_len": 8,
                            }
                        ],
                    },
                    {
                        "kategori": "Test",
                        "saedskifter": [
                            {
                                "saedskiftevariant": "1",
                                "variant": "1",
                                "crop_sequence": ["Græs", "Byg"] * 4,
                                "active_len": 8,
                            }
                        ],
                    },
                ],
            )

    def test_prepared_size_reduction_with_500_shared_and_differing_field_sets(self):
        metadata = large_metadata()
        for differing in (False, True):
            with self.subTest(differing=differing):
                legacy = {"fields": {}, "contributions": {}}
                builder = read_models.PreparedMetadata()
                for index in range(500):
                    base = metadata
                    if differing:
                        changed = deepcopy(metadata[0])
                        changed["years"][0]["afgrode_kode"] = 1000 + index
                        base = [changed, *metadata[1:]]
                    value = field(f"large-{index}")
                    legacy["fields"][value.id] = {"base": base, "overlays": {}}
                    legacy["contributions"][value.id] = read_models.field_contribution(value, base)
                    builder.add_field(value.id, base, {})
                builder.data["contributions"] = legacy["contributions"]
                old_bytes = len(json.dumps(legacy).encode())
                new_bytes = len(json.dumps(builder.data).encode())
                self.assertEqual(len(builder.data["candidate_sets"]), 500 if differing else 1)
                self.assertLess(new_bytes, old_bytes / 10, (old_bytes, new_bytes))

    def test_permanent_crop_preserves_single_cycle_and_eight_year_area_bounds(self):
        value = rich_candidate()
        value.active_len = 1
        values = read_models.compact_years(value)
        self.assertEqual(len(values), 1)
        self.assertEqual(values[0]["fen_fe_ha"], 125)
        bounds = read_models.field_contribution(field(), [read_models.candidate_metadata(value)])
        self.assertEqual(bounds[0]["min_average_ha"], 2)
        self.assertEqual(bounds[0]["min_ha_by_year"], (2,) * 8)

    def test_compact_years_preserve_display_values_without_reports(self):
        full = rich_candidate()
        years = read_models.compact_years(full)
        self.assertEqual([year["fen_fe_ha"] for year in years], [125, 0] * 4)
        self.assertTrue(
            all("db_detail" not in year and "leaching_detail" not in year for year in years)
        )
        self.assertEqual(years[0]["winter_cover"], {"W": 1, "EEA": 1})
        self.assertEqual(years[0]["husdyrgodning_ton_pr_ha"], 4)
        self.assertEqual(years[0]["tildelt_husdyrgodning_udnyttet_kgn_ha"], 20)
        self.assertLess(len(json.dumps(years)), len(full.model_dump_json()) / 3)

    def test_compact_years_keep_whether_the_n_norm_level_cut_the_yield(self):
        full = rich_candidate()
        full.years[0].db_detail["udbytterespons"] = True
        full.years[1].db_detail["udbytterespons"] = False
        years = read_models.compact_years(full)
        self.assertIs(years[0]["has_yield_response"], True)
        self.assertIs(years[1]["has_yield_response"], False)
        self.assertIsNone(years[2]["has_yield_response"])

    def test_economics_statement_adds_each_calculated_fields_average_year_by_area(self):
        value = candidate(200)
        value.active_len = 2
        for year, (revenue, fertiliser) in zip(
            value.years[:2], ((1000, 300), (1400, 500)), strict=True
        ):
            year.db_detail = {
                "indtaegt": revenue,
                "tilskud": 100,
                "goedning": fertiliser,
                "udsaed": 200,
                "omkostninger_total": fertiliser + 200,
            }
        calculated = field("calculated").model_copy(
            update={"rotation_id": value.ref.to_id(), "db2": 1400}
        )
        missing = field("missing").model_copy(update={"rotation_id": value.ref.to_id()})
        fields = [f.model_dump(mode="json") for f in (calculated, field("uncalculated"), missing)]
        statement = read_models.economics_statement(
            fields, {"calculated": value, "uncalculated": value}
        )
        years = [
            {
                "area_ha": 2,
                "indtaegt": 2000,
                "tilskud": 200,
                "goedning": 600,
                "udsaed": 400,
                "omkostninger_total": 1000,
                "db": 400,
            },
            {
                "area_ha": 2,
                "indtaegt": 2800,
                "tilskud": 200,
                "goedning": 1000,
                "udsaed": 400,
                "omkostninger_total": 1400,
                "db": 400,
            },
            *[{"area_ha": 2, "db": 400}] * 6,
        ]
        self.assertEqual(
            statement,
            {
                "area_ha": 2,
                "indtaegt": 2400,
                "tilskud": 200,
                "goedning": 800,
                "andre_goedningsstoffer": 0,
                "udsaed": 400,
                "plantevaern": 0,
                "markarbejde": 0,
                "toerring": 0,
                "andet": 0,
                "omkostninger_total": 1200,
                "db": 1400,
                "years": years,
                "posts": {
                    "indtaegt": [
                        {
                            "navn": "Udbytte",
                            "average": 2400,
                            "years": [2000, 2800, 0, 0, 0, 0, 0, 0],
                        }
                    ],
                    "tilskud": [
                        {
                            "navn": "Tilskud",
                            "average": 200,
                            "years": [200, 200, 0, 0, 0, 0, 0, 0],
                        }
                    ],
                },
                "crops": [
                    {
                        "afgrode_kode": 1,
                        "afgrode_navn": "Crop",
                        "average": {
                            "area_ha": 2,
                            "indtaegt": 2400,
                            "tilskud": 200,
                            "goedning": 800,
                            "udsaed": 400,
                            "omkostninger_total": 1200,
                            "db": 400,
                        },
                        "years": years,
                    }
                ],
            },
        )

    def test_economics_statement_counts_a_field_by_its_beregningsareal(self):
        value = candidate(200)
        mark = field("mark").model_copy(
            update={"rotation_id": value.ref.to_id(), "db2": 300, "fradragsareal_ha": 0.5}
        )
        statement = read_models.economics_statement(
            [mark.model_dump(mode="json")], {"mark": value}
        )
        self.assertEqual((statement["area_ha"], statement["db"]), (1.5, 300))
        self.assertEqual(statement["years"][0], {"area_ha": 1.5, "db": 300})

    def saved_fields(self, pick, repriced=None):
        """The saved response's one field (4 ha, db2 400), valued by `repriced` as the result is."""
        saved = field("saved").model_copy(
            update={"rotation_id": pick.ref.to_id(), "area_ha": 4, "db2": 400}
        )
        repriced = repriced or {}
        return read_models.saved_response(
            {"fields": [saved.model_dump(mode="json")]},
            repriced,
            {"saved": read_models.compact_years(repriced.get("saved", pick))},
        )["fields"]

    def test_saved_response_values_a_field_by_its_repriced_pick_in_the_saved_area(self):
        pick, repriced = candidate(100), candidate(350)
        response = {"fields": self.saved_fields(pick), "unrelated": "kept"}
        saved = read_models.saved_response(
            response, {"saved": repriced}, {"saved": read_models.compact_years(repriced)}
        )
        (value,) = saved["fields"]
        self.assertEqual(
            (value["db2"], value["area_ha"], value["rotation_id"]), (1400, 4, pick.ref.to_id())
        )
        self.assertEqual(saved["unrelated"], "kept")

    def test_saved_response_values_a_repriced_pick_in_the_saved_beregningsareal(self):
        pick, repriced = candidate(100), candidate(350)
        [saved] = self.saved_fields(pick)
        response = {"fields": [{**saved, "fradragsareal_ha": 1}]}
        [value] = read_models.saved_response(
            response, {"saved": repriced}, {"saved": read_models.compact_years(repriced)}
        )["fields"]
        self.assertEqual((value["db2"], value["area_ha"]), (350 * 3, 4))

    def test_saved_response_leaves_a_field_without_a_repriced_pick_as_returned(self):
        pick = candidate(100)
        saved = read_models.saved_response(
            {"fields": self.saved_fields(pick)},
            {},
            {"saved": read_models.compact_years(pick)},
        )
        self.assertEqual(saved["fields"][0]["db2"], 400)

    def test_saved_response_flags_a_repriced_pick_without_economics(self):
        pick, repriced = candidate(100), candidate(350)
        for year in repriced.years:
            year.db_detail = {"economics_missing": True}
        (value,) = self.saved_fields(pick, {"saved": repriced})
        self.assertTrue(value["economics_missing"])
        self.assertFalse(self.saved_fields(pick)[0]["economics_missing"])

    def test_saved_statement_values_a_field_by_its_repriced_pick_in_the_saved_area(self):
        pick, repriced = candidate(100), candidate(350)
        pick.years[0].db_detail = {"indtaegt": 1000}
        repriced.years[0].db_detail = {"indtaegt": 3000}
        statement = read_models.saved_statement(
            self.saved_fields(pick, {"saved": repriced}), {"saved": pick}, {"saved": repriced}
        )
        self.assertEqual((statement["area_ha"], statement["db"]), (4, 1400))
        self.assertEqual(statement["indtaegt"], 12000)

    def test_saved_statement_keeps_the_optimizers_valuation_without_a_repriced_pick(self):
        pick = candidate(100)
        pick.years[0].db_detail = {"indtaegt": 1000}
        statement = read_models.saved_statement(self.saved_fields(pick), {"saved": pick}, {})
        self.assertEqual(
            (statement["area_ha"], statement["db"], statement["indtaegt"]), (4, 400, 4000)
        )

    def test_saved_statement_skips_a_repriced_pick_without_economics(self):
        pick, repriced = candidate(100), candidate(350)
        pick.years[0].db_detail = {"indtaegt": 1000}
        for year in repriced.years:
            year.db_detail = {"economics_missing": True}
        statement = read_models.saved_statement(
            self.saved_fields(pick, {"saved": repriced}), {"saved": pick}, {"saved": repriced}
        )
        self.assertEqual((statement["area_ha"], statement["db"]), (0, 0))

    def test_repriced_picks_are_found_with_the_chosen_candidate_or_a_copy_of_their_own(self):
        picks = {id: candidate(100, str(index)) for index, id in enumerate("abcd", 1)}
        priced = {id: candidate(350, str(index)) for index, id in enumerate("abcd", 1)}

        def dumped(id):
            return priced[id].model_dump(mode="json")

        setups_by_field = {
            "a": {"economics_candidate": dumped("a")},
            "b": {"economics_candidate": dumped("a"), "economics_pick": dumped("b")},
            "c": {"economics_candidate": dumped("a")},
            "d": {},
        }
        repriced = read_model_store.repriced_picks(setups_by_field, picks)
        self.assertEqual(sorted(repriced), ["a", "b"])
        self.assertEqual(repriced["a"].ref, picks["a"].ref)
        self.assertEqual(repriced["b"].ref, picks["b"].ref)
        self.assertEqual(
            {id: value.avg_db_kr_ha for id, value in repriced.items()}, {"a": 350, "b": 350}
        )

    def test_saved_statement_itemizes_each_field_with_the_overrides_it_was_priced_with(self):
        again, kept = candidate(100), candidate(100, "2")
        fields = [
            field(id).model_copy(update={"rotation_id": value.ref.to_id()}).model_dump(mode="json")
            for id, value in (("again", again), ("kept", kept))
        ]
        with patch.object(read_models.statement_posts, "year_posts", return_value=[]) as posts:
            read_models.saved_statement(
                fields,
                {"again": again, "kept": kept},
                {"again": candidate(350)},
                selected_key="optimizer",
                repriced_key="repriced",
            )
        self.assertEqual(
            Counter(call.args[1] for call in posts.call_args_list),
            {"optimizer": 8, "repriced": 8},
        )

    def test_economics_statement_splits_each_line_by_regnskabspost(self):
        value = candidate(0)
        value.active_len = 1
        value.years[0].db_detail = {
            "indtaegt": 1000,
            "halm_indtaegt": 150,
            "tilskud": 100,
            "linjer": [
                {
                    "kategori": "Gødning",
                    "behandling": "Handelsgødning, N (150 kg/ha)",
                    "udgift_kr_ha": 300,
                },
                {"kategori": "Markarbejde", "behandling": "Pløjning", "udgift_kr_ha": 100},
                {"kategori": "Ukendt", "behandling": "Ignored", "udgift_kr_ha": 999},
            ],
        }
        calculated = field("calculated").model_copy(
            update={"rotation_id": value.ref.to_id(), "db2": 0}
        )
        statement = read_models.economics_statement(
            [calculated.model_dump(mode="json")], {"calculated": value}
        )
        self.assertEqual(
            statement["posts"]["indtaegt"],
            [
                {"navn": "Udbytte", "average": 1700, "years": [1700, 0, 0, 0, 0, 0, 0, 0]},
                {"navn": "Halm", "average": 300, "years": [300, 0, 0, 0, 0, 0, 0, 0]},
            ],
        )
        self.assertEqual(
            statement["posts"]["goedning"],
            [
                {
                    "navn": "Handelsgødning, N",
                    "average": 600,
                    "years": [600, 0, 0, 0, 0, 0, 0, 0],
                }
            ],
        )
        self.assertEqual(statement["posts"]["markarbejde"][0]["navn"], "Pløjning")
        self.assertNotIn("andet", statement["posts"])

    def test_economics_statement_splits_each_year_by_afgroede(self):
        value = candidate(0)
        value.active_len = 2
        for index, year in enumerate(value.years):
            year.year.afgrode_kode = 10 + index % 2
            year.year.afgrode_navn = f"Crop {year.year.afgrode_kode}"
            year.db_detail = {"indtaegt": 100 * (index % 2 + 1)}
        calculated = field("calculated").model_copy(
            update={"rotation_id": value.ref.to_id(), "db2": 0}
        )
        statement = read_models.economics_statement(
            [calculated.model_dump(mode="json")], {"calculated": value}
        )
        by_crop = {crop["afgrode_kode"]: crop for crop in statement["crops"]}
        self.assertEqual(statement["indtaegt"], 300)
        self.assertEqual(by_crop[10]["average"], {"area_ha": 1, "indtaegt": 100})
        self.assertEqual(by_crop[11]["average"], {"area_ha": 1, "indtaegt": 200})
        self.assertEqual(by_crop[10]["years"][1], {"area_ha": 0})
        self.assertEqual(by_crop[11]["years"][1], {"area_ha": 2, "indtaegt": 400})
        self.assertEqual([year["indtaegt"] for year in statement["years"][:2]], [200, 400])

    def test_compact_years_keep_an_inferred_mellemafgroede_or_tidlig_saaning(self):
        full = rich_candidate()
        full.years[0].leaching_detail["mellemafgroede_eller_tidlig_saaning"] = True
        years = read_models.compact_years(full)
        self.assertTrue(years[0]["winter_cover"]["mellemafgroede_eller_tidlig_saaning"])

    def test_area_contributions_and_yearly_totals_match_existing_calculations(self):
        first, second = rich_candidate(), rich_candidate("2")
        second.years[0].year.afgrode_kode = 11
        fields = [
            field("locked").model_copy(
                update={
                    "rotation_id": first.ref.to_id(),
                    "allowed_rotation_ids": [first.ref.to_id()],
                    "kvotegivende": True,
                    "area_ha": 4,
                }
            ),
            field("unlocked").model_copy(update={"rotation_id": second.ref.to_id()}),
        ]
        full = {f.id: [first, second] for f in fields}
        contributions = {
            f.id: read_models.field_contribution(
                f, [read_models.candidate_metadata(value) for value in full[f.id]]
            )
            for f in fields
        }
        expected = [vars(value) for value in crop_area_ranges(fields, full)]
        self.assertEqual(
            read_models.combine_contributions(contributions), json.loads(json.dumps(expected))
        )
        chosen = {"locked": first, "unlocked": second}
        with patch.object(repository, "selected_evaluations", return_value=(fields, chosen)):
            expected_totals = [
                vars(value) for value in compute_yearly_summary("farm", "sim", EMAIL)
            ]
        self.assertEqual(
            read_models.yearly_totals(
                fields, {key: read_models.compact_years(value) for key, value in chosen.items()}
            ),
            expected_totals,
        )

    def test_yearly_totals_use_the_beregningsareal(self):
        value = candidate(200)
        for year in value.years:
            year.leaching_kg_n_ha = 10
        mark = field("mark").model_copy(
            update={"kvotegivende": True, "retention": 25, "fradragsareal_ha": 0.5}
        )
        [first, *_] = read_models.yearly_totals(
            [mark], {"mark": read_models.compact_years(value)}
        )
        # 2 ha with 0.5 ha fradragsareal: 7.5 kg N/ha after retention on 1.5 ha.
        self.assertEqual(first["total_n_load_kg"], 7.5 * 1.5)
        self.assertEqual(first["total_db2"], 200 * 1.5)

    def test_history_totals_are_keyed_by_the_three_history_years(self):
        history = SimpleNamespace(years=rich_candidate().years[:3], active_len=3)
        totals = read_models.yearly_totals(
            [field("history")], {"history": read_models.compact_years(history)}, history=True
        )
        self.assertEqual([total["year"] for total in totals], [2024, 2025, 2026])


class ReadModelTests(DatabaseTests):
    def setUp(self):
        super().setUp()
        main.app.dependency_overrides[current_user] = lambda: AuthenticatedUser(email=EMAIL)
        self.addCleanup(main.app.dependency_overrides.clear)

    def test_publish_simulation_inserts_and_replaces_snapshot(self):
        data = {"fields": [{"id": "first"}]}
        prepared = {"fields": {"first": {"base": [], "overlays": {}}}}
        with self.sessions.begin() as session:
            session.execute(delete(views))
            read_model_store.publish_simulation(session, "sim", 0, data, prepared)
        with self.sessions() as session:
            inserted = session.execute(select(views)).one()
        self.assertEqual(
            (inserted.data, inserted.prepared), (data, {"version": 3, "contributions": {}})
        )
        self.assertEqual(
            (inserted.input_revision, inserted.status, inserted.view_version, inserted.generation),
            (0, "done", 1, 0),
        )
        self.assertIsNone(inserted.error)

        data = {"fields": [{"id": "replacement"}]}
        prepared = {"fields": {"replacement": {"base": [], "overlays": {}}}}
        with self.sessions.begin() as session:
            session.execute(
                update(views).values(
                    status="failed", generation=3, error={"code": "PREPARATION_FAILED"}
                )
            )
            read_model_store.publish_simulation(session, "sim", 1, data, prepared)
        with self.sessions() as session:
            replaced = session.execute(select(views)).one()
        self.assertEqual(
            (replaced.data, replaced.prepared), (data, {"version": 3, "contributions": {}})
        )
        self.assertEqual(
            (replaced.input_revision, replaced.status, replaced.view_version, replaced.generation),
            (1, "done", 2, 3),
        )
        self.assertIsNone(replaced.error)

    def publish_result(self, without_economics=()):
        value = rich_candidate()
        fields = [
            field(id).model_copy(
                update={
                    "rotation_id": value.ref.to_id(),
                    "crop_rotation": [y.year for y in value.years],
                    "db2": 400,
                    "leaching": 20,
                    "n_load": 10,
                    "fen": 125,
                }
            )
            for id in ("field-b", "field-a")
        ]
        selected = {f.id: value.model_dump(mode="json") for f in fields}
        for field_id in without_economics:
            for year in selected[field_id]["years"]:
                year["db_detail"]["economics_missing"] = True
        output = {
            "response": {
                "status": "OPTIMAL",
                "objective_db2": 800,
                "total_n_load_kg": 20,
                "total_leaching_kg": 40,
                "total_fen": 250,
                "fields": [f.model_dump(mode="json") for f in fields],
                "assignments": [],
            },
            "fields_before": [field(f.id).model_dump(mode="json") for f in fields],
            "selected_candidates": selected,
        }
        run = self.submit()
        _, _, token = optimization_store.claim("sim", run.run_id)
        self.assertTrue(optimization_store.finish("sim", run.run_id, token, 0, output=output))
        return value, run, token, output

    def test_edit_uses_aggregate_summaries_without_candidate_metadata(self):
        self.publish_result()
        with self.sessions.begin() as session:
            before = session.execute(select(views.c.prepared)).scalar_one()
            session.execute(
                update(caches).values(
                    data={"candidates": "unreadable"}, optimizer_input={"candidates": "unreadable"}
                )
            )
        self.assertEqual(before["version"], 3)
        self.assertNotIn("candidate_sets", before)
        queries = []

        def record(conn, cursor, sql, params, context, many):
            queries.append(sql)

        event.listen(self.engine, "before_cursor_execute", record)
        try:
            self.edit(area_ha=4)
        finally:
            event.remove(self.engine, "before_cursor_execute", record)
        self.assertFalse(any("simulation_field_candidates" in sql for sql in queries))
        with self.sessions() as session:
            after = session.execute(select(views.c.prepared)).scalar_one()
        self.assertNotIn("candidate_sets", after)
        self.assertEqual(after["contributions"]["field-a"], before["contributions"]["field-a"])
        self.assertNotEqual(after["contributions"]["field-b"], before["contributions"]["field-b"])

    def test_legacy_edits_discard_candidate_metadata_without_rewriting_caches(self):
        self.publish_result()
        with self.sessions.begin() as session:
            legacy = {
                "fields": {
                    "field-b": {
                        "base": [read_models.candidate_metadata(candidate())],
                        "overlays": {},
                    }
                },
                "contributions": {},
            }
            session.execute(update(views).values(prepared=legacy))
            cached_before = session.execute(select(caches.c.data)).scalars().all()
        self.edit(area_ha=4)
        with self.sessions() as session:
            prepared = session.execute(select(views.c.prepared)).scalar_one()
            self.assertEqual(session.execute(select(caches.c.data)).scalars().all(), cached_before)
        self.assertEqual(prepared["version"], 3)
        self.assertNotIn("fields", prepared)
        self.assertNotIn("candidate_sets", prepared)

    def test_edit_projection_matches_fields_and_preserves_saved_comparison_after_failure(self):
        _, old_run, old_token, output = self.publish_result()
        before = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        self.queue.send_message.reset_mock()
        with self.sessions.begin() as session:
            session.execute(
                update(caches).values(
                    data={"candidates": "unreadable"}, optimizer_input={"candidates": "unreadable"}
                )
            )
        caches.drop(self.engine)
        self.edit(area_ha=4, retention=75)
        self.edit(allowed_rotation_ids=["1:1:100"])
        self.edit(allowed_rotation_ids=[])
        after = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        current = SimulationView.model_validate(after)
        edited = next(f for f in current.data.fields if f.id == "field-b")
        self.assertEqual((edited.db2, edited.fen, edited.n_load), (800, 250, 10))
        self.assertEqual(
            simulation_store.get_simulation_field("farm", "sim", edited.id, EMAIL), edited
        )
        self.assertEqual(current.data.yearly_summary[0].total_db2, 1200)
        self.assertEqual(current.data.yearly_summary[0].total_fen, 750)
        self.assertEqual(after["data"]["saved_result"], before["data"]["saved_result"])
        self.assertGreater(after["view_version"], before["view_version"])
        self.queue.send_message.assert_not_called()
        self.assertFalse(
            optimization_store.finish("sim", old_run.run_id, old_token, 0, output=output)
        )
        run = self.submit(self.request(3))
        _, _, token = optimization_store.claim("sim", run.run_id)
        optimization_store.finish(
            "sim", run.run_id, token, 3, error={"code": "FAILED", "message": "Failed"}
        )
        self.assertEqual(
            read_model_store.get_simulation_view("farm", "sim", EMAIL)["data"], after["data"]
        )

    def test_manual_projection_uses_one_field_and_publishes_transactionally(self):
        _, _, _, _ = self.publish_result()
        before = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        value = rich_candidate("manual")
        value.years[0].year.afgrode_kode = 11
        value.years[0].db_kr_ha = 500
        request = UpdateFieldRequest(
            rotation_id=value.ref.to_id(),
            allowed_rotation_ids=[value.ref.to_id()],
            crop_rotation=[y.year for y in value.years],
            db2=475,
            leaching=20,
            n_load=10,
            fen=125,
        )
        with self.sessions.begin() as session:
            session.execute(
                update(caches).values(
                    data={"candidates": "unreadable"}, optimizer_input={"candidates": "unreadable"}
                )
            )
        caches.drop(self.engine)
        edited = simulation_store.save_manual_rotation(
            "farm", "sim", "field-b", value, request, EMAIL, 0
        )
        after = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        self.assertEqual(after["data"]["field_years"]["field-b"][0]["db_kr_ha"], 500)
        self.assertEqual(after["data"]["saved_result"], before["data"]["saved_result"])
        expected = read_models.combine_contributions(
            {
                "field-b": read_models.field_contribution(
                    edited, [read_models.candidate_metadata(value)]
                )
            }
        )
        actual = {v["afgrode_kode"]: v for v in after["data"]["crop_area_ranges"]}
        self.assertEqual(
            actual[11], next(value for value in expected if value["afgrode_kode"] == 11)
        )
        with (
            patch.object(read_model_store, "refresh_simulation_view", side_effect=RuntimeError),
            self.assertRaises(RuntimeError),
        ):
            self.edit(area_ha=8)
        self.assertEqual(read_model_store.get_simulation_view("farm", "sim", EMAIL), after)

    def test_backfill_saved_projection_and_list_metadata_without_full_cache_reads(self):
        self.publish_result()
        before = read_model_store.get_simulation_view("farm", "sim", EMAIL)["data"]
        with self.sessions.begin() as session:
            session.execute(delete(views))
            job = read_model_store.schedule_preparation(session, "prepare_simulation_view", "sim")
        caches.drop(self.engine)
        read_model_worker.execute(job, CONTEXT)
        after = read_model_store.get_simulation_view("farm", "sim", EMAIL)["data"]
        self.assertEqual(after["saved_result"], before["saved_result"])
        self.assertEqual(after["field_years"], before["field_years"])
        # Optimization retains its creation catalog; backfill rebuilds it from
        # effective candidates. The numerical/display projections still match.
        for key in ("fields", "yearly_summary", "crop_area_ranges", "comparison_availability"):
            self.assertEqual(after[key], before[key])
        self.assertEqual(
            after["yearly_optimization_candidates"], before["yearly_optimization_candidates"]
        )
        listed = simulation_store.list_simulations("farm", EMAIL)
        self.assertEqual(listed[0].comparison_availability, {"kind": "ready"})
        self.assertEqual(
            TestClient(main.app).get("/api/v0/farms/farm/simulations").status_code, 200
        )
        with self.sessions.begin() as session:
            self.assertIsNone(
                read_model_store.schedule_preparation(session, "prepare_simulation_view", "sim")
            )

    def test_saved_result_shows_the_economics_of_its_selected_rotations(self):
        self.publish_result()
        view = TestClient(main.app).get("/api/v0/farms/farm/simulations/sim/view").json()
        saved = view["data"]["savedResult"]
        statement = saved["economicsStatement"]
        self.assertEqual(statement["areaHa"], 4)
        self.assertEqual(statement["db"], saved["response"]["objectiveDb2"])
        self.assertEqual(statement["omkostningerTotal"], 0)
        self.assertEqual(statement["andreGoedningsstoffer"], 0)

    def test_saved_result_counts_only_the_fields_with_economics(self):
        self.publish_result(without_economics=["field-a"])
        view = TestClient(main.app).get("/api/v0/farms/farm/simulations/sim/view").json()
        saved = view["data"]["savedResult"]
        self.assertEqual(
            {f["id"]: f["economicsMissing"] for f in saved["response"]["fields"]},
            {"field-a": True, "field-b": False},
        )
        self.assertEqual(saved["economicsStatement"]["areaHa"], 2)
        self.assertEqual(saved["economicsStatement"]["db"], 400)

    def saved_figures(self):
        """What the saved result shows of the economics: regnskab, db2 per field, field-b's year."""
        view = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        result = view["data"]["saved_result"]
        statement = result["economics_statement"]
        return (
            (statement["area_ha"], statement["db"], result["economics_snapshot"]["name"]),
            {field["id"]: field["db2"] for field in result["response"]["fields"]},
            result["field_years"]["field-b"][0]["db_kr_ha"],
        )

    def priced(self, value, db_kr_ha):
        """A copy of a candidate priced as a recalculation would price it."""
        value = value.model_copy(deep=True)
        value.avg_db_kr_ha = db_kr_ha
        for year in value.years:
            year.db_kr_ha = db_kr_ha
        return value.model_dump(mode="json")

    def test_saved_result_follows_a_recalculation_but_not_a_field_edit(self):
        value, _, _, _ = self.publish_result()
        self.assertEqual(
            self.saved_figures(), ((4, 800, STANDARD_NAME), {"field-a": 400, "field-b": 400}, 200)
        )
        # What the recalculation job stores: the re-priced candidate and the profile.
        profile = EconomicsSnapshot(source_id="profile", name="Profil", revision=3)
        with self.sessions.begin() as session:
            row = session.execute(select(setups.c.data, setups.c.fields)).one()
            fields = {**row.fields}
            fields["field-b"]["economics_candidate"] = self.priced(value, 500)
            session.execute(
                update(setups).values(
                    fields=fields,
                    data={**row.data, "economics_snapshot": profile.model_dump(mode="json")},
                )
            )
            read_model_store.refresh_simulation_view(session, "sim")
        repriced = ((4, 400 + 500 * 2, "Profil"), {"field-a": 400, "field-b": 1000}, 500)
        self.assertEqual(self.saved_figures(), repriced)
        self.edit(area_ha=8)
        self.assertEqual(self.saved_figures(), repriced)

    def test_saved_result_prices_the_pick_of_a_field_changed_since_the_run(self):
        value, _, _, _ = self.publish_result()
        other = candidate(300, "2")
        profile = EconomicsSnapshot(source_id="profile", name="Profil", revision=3)

        def recalculate(**kept):
            # The field was locked to another rotation after the run, and a recalculation
            # prices that rotation as its chosen candidate. It prices the pick it was changed
            # from too, as a copy of its own.
            with self.sessions.begin() as session:
                row = session.execute(select(setups.c.data, setups.c.fields)).one()
                fields = {**row.fields}
                fields["field-b"].update(
                    allowed_rotation_ids=[other.ref.to_id()],
                    fixed_candidate=other.model_dump(mode="json"),
                    fixed=dict(
                        rotation_id=other.ref.to_id(),
                        crop_rotation=[y.year.model_dump(mode="json") for y in other.years],
                        db2=600,
                        fen=0,
                        n_load=0,
                        leaching=0,
                    ),
                    economics_candidate=self.priced(other, 300),
                    **kept,
                )
                session.execute(
                    update(setups).values(
                        fields=fields,
                        data={**row.data, "economics_snapshot": profile.model_dump(mode="json")},
                    )
                )
                read_model_store.refresh_simulation_view(session, "sim")

        # Without a priced copy of the pick, the saved result keeps the optimizer's valuation.
        recalculate()
        self.assertEqual(
            self.saved_figures(), ((4, 800, "Profil"), {"field-a": 400, "field-b": 400}, 200)
        )
        recalculate(economics_pick=self.priced(value, 500))
        self.assertEqual(
            self.saved_figures(),
            ((4, 400 + 500 * 2, "Profil"), {"field-a": 400, "field-b": 1000}, 500),
        )
        view = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        shown = {field["id"]: field for field in view["data"]["saved_result"]["response"]["fields"]}
        self.assertEqual(shown["field-b"]["rotation_id"], value.ref.to_id())
        live = {field["id"]: field for field in view["data"]["fields"]}
        self.assertEqual(live["field-b"]["rotation_id"], other.ref.to_id())

    def test_backfill_after_failed_new_run_preserves_successful_provenance(self):
        _, successful, _, _ = self.publish_result()
        run = self.submit()
        _, _, token = optimization_store.claim("sim", run.run_id)
        optimization_store.finish(
            "sim", run.run_id, token, 0, error={"code": "FAILED", "message": "Failed"}
        )
        with self.sessions.begin() as session:
            session.execute(delete(views))
            job = read_model_store.schedule_preparation(session, "prepare_simulation_view", "sim")
        read_model_worker.execute(job, CONTEXT)
        saved = read_model_store.get_simulation_view("farm", "sim", EMAIL)["data"]["saved_result"]
        self.assertEqual(saved["run_id"], successful.run_id)

    def test_scheduled_backfill_skips_active_queue_and_stale_preparation_cannot_publish(self):
        with self.sessions.begin() as session:
            session.execute(delete(views))
            job = read_model_store.schedule_preparation(session, "prepare_simulation_view", "sim")
        with self.sessions.begin() as session:
            self.assertIsNone(
                read_model_store.schedule_preparation(session, "prepare_simulation_view", "sim")
            )
        build = read_model_store.build_simulation

        def changed(session, simulation_id):
            data = build(session, simulation_id)
            with self.sessions.begin() as editing:
                editing.execute(update(setups).values(revision=1))
            return data

        with patch.object(read_model_store, "build_simulation", side_effect=changed):
            read_model_worker.execute(job, CONTEXT)
        self.assertIsNone(read_model_store.get_simulation_view("farm", "sim", EMAIL)["data"])

    def test_invalid_input_is_failed_and_deleted_jobs_do_not_publish(self):
        job = self.history_inputs()
        self.years.side_effect = ValueError("Invalid input")
        with self.assertRaises(CalculationFailedError):
            read_model_worker.execute(job, CONTEXT)
        self.assertEqual(
            read_model_store.get_farm_view("farm", EMAIL)["error"]["code"], "INVALID_INPUT"
        )
        with self.sessions.begin() as session:
            session.execute(delete(farm_table).where(farm_table.c.id == "farm"))
        read_model_worker.execute(job, CONTEXT)
        with self.sessions() as session:
            self.assertEqual(session.execute(select(details)).all(), [])

    def test_stale_execution_cannot_fail_new_retry_generation(self):
        job = self.history_inputs()
        with self.sessions.begin() as session:
            session.execute(update(farm_views).values(status="failed"))
            newer = read_model_store.schedule_preparation(session, "prepare_farm_history", "farm")
        with patch.object(read_model_worker, "_history", side_effect=AssertionError):
            preparation_jobs.dispatch(job)
        with self.sessions() as session:
            row = session.execute(select(farm_views)).one()
            self.assertEqual((row.status, row.generation), ("queued", newer.generation))

    def history_inputs(self, count=2, fradragsareal_ha=0):
        values = [
            field(f"history-{index}").model_copy(update={"imk_id": index + 1})
            for index in range(count)
        ]
        with self.sessions.begin() as session:
            for value in values:
                session.execute(
                    field_table.insert().values(
                        id=value.id, farm_id="farm", data=value.model_dump(mode="json")
                    )
                )
            job = read_model_store.invalidate_farm(session, "farm")
        contexts = {
            value.imk_id: SimpleNamespace(
                jbnr=5, kvotegivende=index % 2 == 0, fradragsareal_ha=fradragsareal_ha
            )
            for index, value in enumerate(values)
        }
        self.enterContext(
            patch.object(repository, "_registry_contexts_for_imk_ids", return_value=contexts)
        )
        self.years = self.enterContext(
            patch.object(
                repository, "_historical_years_for_context", return_value=rich_candidate().years
            )
        )
        return job

    def test_history_worker_stores_details_and_view_and_duplicate_delivery_is_free(self):
        job = self.history_inputs()
        self.assertIsNone(read_model_store.get_farm_view("farm", EMAIL)["data"])
        with self.assertRaises(ReadModelNotReadyError), self.sessions() as session:
            read_model_store.require_farm_ready(session, "farm")
        read_model_worker.execute(job, CONTEXT)
        view = FarmView.model_validate(read_model_store.get_farm_view("farm", EMAIL))
        self.assertEqual(view.status, "done")
        self.assertEqual(len(view.data.fields), 2)
        self.assertEqual(view.data.yearly_summary[0].total_fen, 500)
        with patch.object(repository, "_historical_years_for_context", side_effect=AssertionError):
            read_model_worker.execute(job, CONTEXT)
            stored = repository.get_field_historical_years("farm", "history-0", EMAIL)
            response = TestClient(main.app).get("/api/v0/farms/farm/view")
            self.assertEqual(response.status_code, 200)
            self.assertNotIn("dbDetail", response.json()["data"]["fieldYears"]["history-0"][0])
            self.assertEqual(stored[0].db_detail["udbytte"], 125)

    def test_history_worker_calculates_on_the_area_without_the_fradragsareal(self):
        job = self.history_inputs(count=1, fradragsareal_ha=0.5)
        read_model_worker.execute(job, CONTEXT)
        view = FarmView.model_validate(read_model_store.get_farm_view("farm", EMAIL))
        [stored] = view.data.fields
        self.assertEqual((stored.area_ha, stored.fradragsareal_ha), (2, 0.5))
        self.assertEqual(
            (stored.db2, stored.leaching, stored.n_load, stored.fen), (300, 15, 7.5, 93.75)
        )
        self.assertEqual(view.data.yearly_summary[0].total_fen, 187.5)
        with self.sessions() as session:
            saved = session.execute(select(field_table.c.data)).scalar_one()
        self.assertEqual(saved["fradragsareal_ha"], 0.5)

    def test_stale_history_job_cannot_overwrite_new_inputs(self):
        job = self.history_inputs()
        original = self.years.return_value

        def changed(_):
            with self.sessions.begin() as session:
                read_model_store.invalidate_farm(session, "farm")
            return original

        self.years.side_effect = changed
        read_model_worker.execute(job, CONTEXT)
        with self.sessions() as session:
            self.assertEqual(session.execute(select(farm_views.c.status)).scalar_one(), "queued")
            self.assertEqual(session.execute(select(details.c.field_id)).all(), [])
        self.assertIsNone(read_model_store.get_farm_view("farm", EMAIL)["data"])

    def test_one_failed_attempt_and_explicit_retry_generation(self):
        job = self.history_inputs()
        self.years.side_effect = RuntimeError("transient")
        with self.assertRaises(CalculationFailedError):
            read_model_worker.execute(job, CONTEXT)
        self.assertEqual(self.years.call_count, 1)
        self.assertEqual(read_model_store.get_farm_view("farm", EMAIL)["status"], "failed")
        with self.sessions.begin() as session:
            retry = read_model_store.schedule_preparation(session, "prepare_farm_history", "farm")
        self.assertEqual(retry.generation, 1)
        read_model_worker.execute(job, CONTEXT)
        self.years.side_effect = None
        read_model_worker.execute(retry, CONTEXT)
        self.assertEqual(read_model_store.get_farm_view("farm", EMAIL)["status"], "done")

    def test_active_advisory_lock_defers_duplicate_job(self):
        from app.domain.creation import CreationActiveError

        job = self.history_inputs()
        original = read_model_worker._history

        def duplicate(session, job, context):
            with self.assertRaises(CreationActiveError):
                read_model_worker.execute(job, context)
            return original(session, job, context)

        with patch.object(read_model_worker, "_history", side_effect=duplicate):
            read_model_worker.execute(job, CONTEXT)
        self.assertEqual(self.years.call_count, 2)

    def test_batch_registration_dispatch_inputs_are_small_and_no_history_is_calculated(self):
        contexts = {
            index: SimpleNamespace(jbnr=5, kvotegivende=True, fradragsareal_ha=0)
            for index in range(1, 245)
        }
        with (
            patch.object(repository, "_registry_contexts_for_imk_ids", return_value=contexts),
            patch.object(repository, "_soil_data_for_context", return_value=((), 3, 1)),
            patch.object(repository, "_historical_years_for_context", side_effect=AssertionError),
        ):
            fields, job = repository.register_fields(
                "farm",
                [
                    CreateFieldRequest(imk_id=index, name=str(index), area_ha=2)
                    for index in range(1, 245)
                ],
                EMAIL,
            )
        self.assertEqual(len(fields), 244)
        self.assertEqual(job.expected_revision, 1)
        self.assertLess(len(job.model_dump_json()), 300)
        self.assertIsNone(read_model_store.get_farm_view("farm", EMAIL)["data"])
        with self.assertRaises(ReadModelNotReadyError), self.sessions() as session:
            read_model_store.require_farm_ready(session, "farm")

    def test_view_queries_are_constant_with_500_fields_and_90500_candidates(self):
        base = rich_candidate()
        metadata = large_metadata()
        fields = [
            field(f"large-{index}").model_copy(update={"rotation_id": "1:1:100"})
            for index in range(500)
        ]
        prepared = {value.id: metadata for value in fields}
        years = {value.id: read_models.compact_years(base) for value in fields}
        data, contributions = read_models.simulation_data(fields, prepared, years)
        view_prepared = read_models.normalize_prepared(
            {
                "fields": {
                    key: {"base": values, "overlays": {}} for key, values in prepared.items()
                },
                "contributions": contributions,
            }
        )
        publication_bindings = []

        def record_publication(conn, cursor, sql, params, context, many):
            if sql.startswith("INSERT INTO simulation_read_model"):
                documents = [value.obj for value in params.values() if isinstance(value, Jsonb)]
                publication_bindings.append(
                    (
                        sum(value is data for value in documents),
                        sum(value is view_prepared for value in documents),
                    )
                )

        event.listen(self.engine, "before_cursor_execute", record_publication)
        try:
            with self.sessions.begin() as session:
                read_model_store.publish_simulation(session, "sim", 0, data, view_prepared)
                # Any accidental full or compact candidate read would be invalid.
                session.execute(
                    update(caches).values(
                        data={"candidates": "unreadable", "padding": "x" * 10000},
                        optimizer_input={"candidates": "unreadable"},
                    )
                )
        finally:
            event.remove(self.engine, "before_cursor_execute", record_publication)
        self.assertEqual(publication_bindings, [(0, 0)])
        queries = []

        def record(conn, cursor, sql, params, context, many):
            queries.append(sql)

        caches.drop(self.engine)
        event.listen(self.engine, "before_cursor_execute", record)
        try:
            view = SimulationView.model_validate(
                read_model_store.get_simulation_view("farm", "sim", EMAIL)
            )
            self.assertEqual(len(view.data.fields), 500)
            self.assertLess(len(view.model_dump_json()), 3_000_000)
            self.assertEqual(len(queries), 1)
            self.assertFalse(any("simulation_field_candidates" in sql for sql in queries))
            queries.clear()
            metadata_view = read_model_store.get_simulation_view(
                "farm", "sim", EMAIL, include_data=False
            )
            self.assertIsNone(metadata_view["data"])
            self.assertFalse(any("SELECT simulation_read_model.data," in sql for sql in queries))
        finally:
            event.remove(self.engine, "before_cursor_execute", record)

    def test_selected_detail_reads_one_evaluation_not_its_cache(self):
        value = rich_candidate().model_dump(mode="json")
        with self.sessions.begin() as session:
            fields = session.execute(select(setups.c.fields)).scalar_one()
            fields["field-b"]["fixed"] = {"rotation_id": "1:1:100"}
            fields["field-b"]["allowed_rotation_ids"] = ["1:1:100"]
            fields["field-b"]["fixed_candidate"] = value
            session.execute(update(setups).values(fields=fields))
            session.execute(update(caches).values(data={"candidates": "unreadable"}))
        caches.drop(self.engine)
        detail = simulation_store.get_simulation_field_candidate_detail(
            "farm", "sim", "field-b", EMAIL
        )
        self.assertEqual(detail.model_dump(mode="json"), value)

    def test_detail_sql_selects_fixed_saved_manual_and_missing_report(self):
        self.publish_result()
        for fixed, saved, manual, expected in (
            (500, 400, 300, 500),
            (None, 400, 300, 400),
            (None, None, 300, 300),
            (None, None, None, None),
        ):
            with self.subTest(expected=expected), self.sessions.begin() as session:
                setup = session.execute(select(setups.c.fields)).scalar_one()
                output = session.execute(select(results.c.output)).scalar_one()
                for name, amount in (("fixed", fixed), ("manual", manual)):
                    if amount is None:
                        setup["field-b"].pop(f"{name}_candidate", None)
                    else:
                        setup["field-b"][f"{name}_candidate"] = candidate(amount).model_dump(
                            mode="json"
                        )
                if saved is None:
                    output["selected_candidates"].pop("field-b", None)
                else:
                    output["selected_candidates"]["field-b"] = candidate(saved).model_dump(
                        mode="json"
                    )
                session.execute(update(setups).values(fields=setup))
                session.execute(update(results).values(output=output))
            with self.sessions() as session:
                value = simulation_store._selected_candidate(session, "sim", "field-b", "1:1:100")
                self.assertEqual(value.avg_db_kr_ha if value else None, expected)

    def test_result_and_view_publish_roll_back_together(self):
        run = self.submit()
        _, _, token = optimization_store.claim("sim", run.run_id)
        before = read_model_store.get_simulation_view("farm", "sim", EMAIL)["view_version"]
        with (
            patch.object(read_model_store, "publish_optimization", side_effect=RuntimeError),
            self.assertRaises(RuntimeError),
        ):
            optimization_store.finish("sim", run.run_id, token, 0, output={"test": "value"})
        self.assertEqual(self.result().status, "in_progress")
        self.assertEqual(
            read_model_store.get_simulation_view("farm", "sim", EMAIL)["view_version"], before
        )

    def test_missing_view_reads_ignore_active_preparation_lock(self):
        from app.data.creation_store import execution_session

        with self.sessions.begin() as session:
            session.execute(update(views).values(status="queued", data=None))
        with execution_session("sim"):
            response = TestClient(main.app).get("/api/v0/farms/farm/simulations/sim/view")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "missing")
        self.queue.send_message.assert_not_called()
        self.assertIsNone(read_model_store.get_simulation_view("farm", "sim", "other@example.com"))

    def test_full_views_prepare_missing_snapshots_and_migration_placeholders_once(self):
        for table, key, entity_id, path in (
            (farm_views, "farm_id", "farm", "/api/v0/farms/farm/view"),
        ):
            for state in ("missing", "placeholder", "sql_null", "json_null"):
                with self.subTest(table=table.name, state=state):
                    with self.sessions.begin() as session:
                        session.execute(delete(table))
                        if state != "missing":
                            session.execute(
                                table.insert().values(
                                    **{key: entity_id},
                                    status="queued" if state == "placeholder" else "done",
                                    view_version=0 if state == "placeholder" else 1,
                                    data=None if state == "json_null" else null(),
                                )
                            )
                    self.queue.send_message.reset_mock()
                    client = TestClient(main.app)
                    before = client.get(path + "?include_data=false")
                    self.assertEqual(before.status_code, 200)
                    self.assertIsNone(before.json()["data"])
                    self.queue.send_message.assert_not_called()
                    with patch.object(
                        read_model_worker, "execute", wraps=read_model_worker.execute
                    ) as execute:
                        response = client.get(path)
                        again = client.get(path)
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.json()["status"], "done")
                    self.assertGreater(response.json()["viewVersion"], before.json()["viewVersion"])
                    self.assertIsNotNone(response.json()["data"])
                    self.assertEqual(again.json(), response.json())
                    self.queue.send_message.assert_not_called()
                    execute.assert_called_once()
                    job = execute.call_args.args[0]
                    self.assertEqual(job.entity_id, entity_id)
                    self.assertEqual(job.expected_revision, 0)

    def test_ready_views_including_empty_data_do_not_queue_or_change_versions(self):
        with self.sessions.begin() as session:
            read_model_store.publish_simulation(
                session,
                "sim",
                0,
                {
                    "fields": [],
                    "field_years": {},
                    "yearly_summary": [],
                    "crop_area_ranges": [],
                    "saved_result": None,
                },
                {},
            )
        for path in ("/api/v0/farms/farm/view", "/api/v0/farms/farm/simulations/sim/view"):
            with self.subTest(path=path):
                client = TestClient(main.app)
                first = client.get(path)
                second = client.get(path)
                self.assertEqual(first.json()["status"], "done")
                self.assertIsNotNone(first.json()["data"])
                self.assertEqual(first.json()["data"]["fields"], [])
                self.assertEqual(first.json(), second.json())
        self.queue.send_message.assert_not_called()

    def test_revision_mismatches_prepare_the_current_inputs(self):
        for owner, path in ((farm_table, "/api/v0/farms/farm/view"),):
            with self.subTest(owner=owner.name):
                with self.sessions.begin() as session:
                    session.execute(update(owner).values(revision=1))
                self.queue.send_message.reset_mock()
                response = TestClient(main.app).get(path)
                self.assertEqual(response.json()["status"], "done")
                self.assertEqual(response.json()["inputRevision"], 1)
                self.queue.send_message.assert_not_called()
                self.assertIsNotNone(response.json()["data"])

    def test_failed_views_require_explicit_retry_and_reject_old_generation(self):
        for table, kind, _entity_id, path, retry_path in (
            (
                farm_views,
                "prepare_farm_history",
                "farm",
                "/api/v0/farms/farm/view",
                "/api/v0/farms/farm/history/retry",
            ),
        ):
            with self.subTest(kind=kind):
                with self.sessions.begin() as session:
                    session.execute(update(table).values(status="failed", generation=3))
                client = TestClient(main.app)
                self.assertEqual(client.get(path).json()["status"], "failed")
                response = client.post(retry_path)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["status"], "done")
                old = preparation_job(kind, "farm", 0, "sim" if table is views else None, 3)
                with patch.object(read_model_worker, "_history", side_effect=AssertionError):
                    with patch.object(read_model_worker, "_simulation", side_effect=AssertionError):
                        read_model_worker.execute(old, CONTEXT)
                self.assertEqual(client.get(path).json(), response.json())
                self.queue.send_message.assert_not_called()

    def test_simulation_view_preparation_waits_for_creation(self):
        for status in ("queued", "running", "failed"):
            with self.subTest(status=status):
                with self.sessions.begin() as session:
                    session.execute(update(setups).values(creation_status=status))
                response = TestClient(main.app).get("/api/v0/farms/farm/simulations/sim/view")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["status"], status)
                self.assertIsNone(response.json()["data"])
        self.queue.send_message.assert_not_called()

    def test_unauthorized_and_wrong_farm_loads_do_not_schedule_preparation(self):
        with self.sessions.begin() as session:
            session.execute(delete(farm_views))
            session.execute(delete(views))
        main.app.dependency_overrides[current_user] = lambda: AuthenticatedUser(
            email="other@example.com"
        )
        client = TestClient(main.app)
        for path in ("/api/v0/farms/farm/view", "/api/v0/farms/farm/simulations/sim/view"):
            self.assertEqual(client.get(path).status_code, 404)
        main.app.dependency_overrides[current_user] = lambda: AuthenticatedUser(email=EMAIL)
        self.assertEqual(client.get("/api/v0/farms/other/simulations/sim/view").status_code, 404)
        self.queue.send_message.assert_not_called()
        with self.sessions() as session:
            self.assertEqual(session.execute(select(farm_views)).all(), [])
            self.assertEqual(session.execute(select(views)).all(), [])

    def test_concurrent_full_loads_publish_one_job(self):
        for table, path in ((farm_views, "/api/v0/farms/farm/view"),):
            with self.subTest(table=table.name):
                with self.sessions.begin() as session:
                    session.execute(delete(table))
                self.queue.send_message.reset_mock()
                barrier = Barrier(4)

                def load(_, barrier=barrier, path=path):
                    barrier.wait(timeout=10)
                    return TestClient(main.app).get(path)

                with ThreadPoolExecutor(max_workers=4) as executor:
                    responses = list(executor.map(load, range(4)))
                self.assertTrue(all(response.status_code in (200, 409) for response in responses))
                self.assertTrue(
                    all(
                        response.json()["status"] == "done"
                        for response in responses
                        if response.status_code == 200
                    )
                )
                self.queue.send_message.assert_not_called()

    def test_calculation_failure_is_persisted_and_requires_explicit_retry(self):
        self.history_inputs()
        self.years.side_effect = RuntimeError("Calculation unavailable")
        client = TestClient(main.app)
        path = "/api/v0/farms/farm/view"
        response = client.get(path)
        self.assertEqual(response.status_code, 500)
        self.assertEqual(response.json()["detail"]["code"], "CALCULATION_FAILED")
        failed = client.get(path).json()
        self.assertEqual(failed["status"], "failed")
        for _ in range(3):
            self.assertEqual(client.get(path).json(), failed)
        self.years.side_effect = None
        response = client.post("/api/v0/farms/farm/history/retry")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "done")
        self.queue.send_message.assert_not_called()

    def test_field_registration_returns_calculated_fields_without_sqs(self):
        self.history_inputs(count=1)
        with patch.object(repository, "_soil_data_for_context", return_value=((), 3, 1)):
            response = TestClient(main.app).post(
                "/api/v0/farms/farm/fields",
                json={"imkId": 1, "name": "registered", "areaHa": 2},
            )
        self.assertEqual(response.status_code, 201, response.text)
        self.assertGreater(response.json()["db2"], 0)
        self.assertGreater(response.json()["fen"], 0)
        self.assertEqual(read_model_store.get_farm_view("farm", EMAIL)["status"], "done")
        self.queue.send_message.assert_not_called()

    def test_missing_simulation_views_are_read_only_in_both_environments(self):
        path = "/api/v0/farms/farm/simulations/sim/view"
        with self.sessions() as session:
            data = session.execute(select(views.c.data)).scalar_one()
        for environment in ("development", "production"):
            for state in (
                "absent",
                "sql_null",
                "json_null",
                "queued",
                "running",
                "failed",
                "stale",
            ):
                with self.subTest(environment=environment, state=state):
                    with self.sessions.begin() as session:
                        session.execute(delete(views))
                        if state != "absent":
                            session.execute(
                                views.insert().values(
                                    simulation_id="sim",
                                    input_revision=1 if state == "stale" else 0,
                                    status=state
                                    if state in ("queued", "running", "failed")
                                    else "done",
                                    data=null()
                                    if state == "sql_null"
                                    else None
                                    if state == "json_null"
                                    else data,
                                    error={"code": "PREPARATION_FAILED"},
                                )
                            )
                    with self.sessions() as session:
                        before = session.execute(select(views)).all()
                    queries = []

                    def record(conn, cursor, sql, params, context, many, queries=queries):
                        queries.append(sql)

                    event.listen(self.engine, "before_cursor_execute", record)
                    try:
                        with (
                            patch.dict(
                                os.environ, {"APP_ENV": environment, "OPTIMIZER_QUEUE_URL": ""}
                            ),
                            patch.object(read_model_worker, "execute", side_effect=AssertionError),
                            patch.object(
                                read_model_store, "build_simulation", side_effect=AssertionError
                            ),
                            patch.object(
                                read_model_store, "schedule_preparation", side_effect=AssertionError
                            ),
                        ):
                            client = TestClient(main.app)
                            for suffix in ("", "?include_data=false", ""):
                                response = client.get(path + suffix)
                                self.assertEqual(response.status_code, 200)
                                self.assertEqual(response.json()["status"], "missing")
                                self.assertIsNone(response.json()["data"])
                                self.assertIsNone(response.json()["error"])
                    finally:
                        event.remove(self.engine, "before_cursor_execute", record)
                    self.assertEqual(len(queries), 3)
                    self.assertTrue(all(sql.lstrip().startswith("SELECT") for sql in queries))
                    self.assertNotIn("simulation_read_model.data AS view_data", queries[1])
                    with self.sessions() as session:
                        self.assertEqual(session.execute(select(views)).all(), before)
        self.queue.send_message.assert_not_called()

    def test_missing_summary_reports_only_current_active_optimization(self):
        with self.sessions.begin() as session:
            session.execute(delete(views))
            session.execute(
                runs.insert().values(simulation_id="sim", run_id="run", status="queued")
            )
        for result_status, revision, expected in (
            ("queued", 0, "queued"),
            ("in_progress", 0, "running"),
            ("queued", 1, "missing"),
            ("failed", 0, "missing"),
            ("completed", 0, "missing"),
        ):
            with self.subTest(status=result_status, revision=revision):
                with self.sessions.begin() as session:
                    session.execute(
                        update(runs).values(status=result_status, input_revision=revision)
                    )
                for include_data in (True, False):
                    view = read_model_store.get_simulation_view(
                        "farm", "sim", EMAIL, include_data=include_data
                    )
                    self.assertEqual(view["status"], expected)
                    self.assertIsNone(view["data"])
        self.queue.send_message.assert_not_called()

    def test_concurrent_missing_summary_reads_do_not_prepare(self):
        with self.sessions.begin() as session:
            session.execute(delete(views))
        barrier = Barrier(4)

        def load(_):
            barrier.wait(timeout=10)
            return TestClient(main.app).get("/api/v0/farms/farm/simulations/sim/view")

        with patch.object(read_model_worker, "execute", side_effect=AssertionError):
            with ThreadPoolExecutor(max_workers=4) as executor:
                responses = list(executor.map(load, range(4)))
        self.assertTrue(all(response.status_code == 200 for response in responses))
        self.assertTrue(all(response.json()["status"] == "missing" for response in responses))
        self.queue.send_message.assert_not_called()
        with self.sessions() as session:
            self.assertEqual(session.execute(select(views)).all(), [])

    def test_fields_are_available_without_summary_and_retry_route_is_removed(self):
        with self.sessions.begin() as session:
            session.execute(delete(views))
        client = TestClient(main.app)
        path = "/api/v0/farms/farm/simulations/sim"
        with patch.object(read_model_store, "build_simulation", side_effect=AssertionError):
            response = client.get(path + "/fields")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([value["id"] for value in response.json()], ["field-b", "field-a"])
        self.assertEqual(client.post(path + "/view/retry").status_code, 404)
        self.assertEqual(client.get("/api/v0/farms/other/simulations/sim/fields").status_code, 404)
        main.app.dependency_overrides[current_user] = lambda: AuthenticatedUser(
            email="other@example.com"
        )
        self.assertEqual(client.get(path + "/fields").status_code, 404)
        main.app.dependency_overrides[current_user] = lambda: AuthenticatedUser(email=EMAIL)
        with self.sessions.begin() as session:
            session.execute(update(setups).values(creation_status="running"))
        self.assertEqual(client.get(path + "/fields").status_code, 409)
        self.queue.send_message.assert_not_called()

    def test_optimization_recreates_summary_and_failure_leaves_recovery_available(self):
        for yearly in (False, True):
            with self.subTest(yearly=yearly):
                with self.sessions.begin() as session:
                    session.execute(delete(views))
                request = self.request(yearly=yearly)
                kind = "yearly" if yearly else "optimize"
                run = self.submit(request, kind)
                optimizer_worker.execute("sim", run.run_id, CONTEXT)
                self.assertEqual(self.result().status, "completed", self.result().error)
                response = TestClient(main.app).get("/api/v0/farms/farm/simulations/sim/view")
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["status"], "done")
                self.assertIsNotNone(response.json()["data"])
                self.assertEqual(response.json()["data"]["savedResult"]["runId"], run.run_id)

        with self.sessions.begin() as session:
            session.execute(delete(views))
        run = self.submit()
        _, _, token = optimization_store.claim("sim", run.run_id)
        optimization_store.finish(
            "sim", run.run_id, token, 0, error={"code": "FAILED", "message": "Failed"}
        )
        self.assertEqual(
            read_model_store.get_simulation_view("farm", "sim", EMAIL)["status"], "missing"
        )
        self.assertEqual(len(simulation_store.list_simulation_fields("farm", "sim", EMAIL)), 2)
        self.assertEqual(self.submit().status, "queued")

    def test_manual_history_recalculation_completes_and_preserves_simulations(self):
        first = self.history_inputs()
        read_model_worker.execute(first, CONTEXT)
        self.publish_result()
        before = read_model_store.get_simulation_view("farm", "sim", EMAIL)
        newer = rich_candidate().years
        for year in newer:
            year.db_kr_ha = 500
        self.years.return_value = newer
        self.queue.reset_mock()
        response = TestClient(main.app).post("/api/v0/farms/farm/history/retry")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["status"], "done")
        self.assertEqual(response.json()["inputRevision"], first.expected_revision + 1)
        self.queue.send_message.assert_not_called()
        after = read_model_store.get_farm_view("farm", EMAIL)
        self.assertEqual(after["data"]["field_years"]["history-0"][0]["db_kr_ha"], 500)
        self.assertEqual(read_model_store.get_simulation_view("farm", "sim", EMAIL), before)

    def test_migration_round_trip_preserves_source_and_does_not_calculate(self):
        migration = load_migration("20261012_0002_read_models.py")
        with self.engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                migration.downgrade()
                migration.upgrade()
            self.assertEqual(connection.execute(select(setups.c.id)).scalar_one(), "sim")
            self.assertIn("field_historical_detail", inspect(connection).get_table_names())
            self.assertIsNone(connection.execute(select(views.c.data)).scalar_one())
            self.assertEqual(connection.execute(select(farm_views.c.status)).scalar_one(), "queued")

    def test_three_year_history_migration_recalculates_each_farm_on_its_next_load(self):
        read_model_worker.execute(self.history_inputs(), CONTEXT)
        migration = load_migration("20261102_0001_three_year_crop_history.py")
        with self.engine.begin() as connection:
            with Operations.context(MigrationContext.configure(connection)):
                migration.upgrade()
        read_model_store.recover_local_preparations()
        view = read_model_store.get_farm_view("farm", EMAIL)
        self.assertEqual((view["status"], view["data"]), ("queued", None))
        with self.assertRaises(ReadModelNotReadyError):
            repository.get_field_historical_years("farm", "history-0", EMAIL)
        calculated = self.years.call_count
        response = TestClient(main.app).get("/api/v0/farms/farm/view")
        self.assertEqual(response.json()["status"], "done")
        self.assertEqual(self.years.call_count, calculated + 2)
