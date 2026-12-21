"""Settings-only creation and real worker orchestration without persisted alternatives."""

from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from legacy_candidates import caches
from sqlalchemy import delete, event, insert, inspect, select, update
from test_optimizer_lifecycle import CONTEXT, EMAIL, DatabaseTests, candidate, field

from app.data import repository, simulation_store
from app.data import simulation_settings_store as settings
from app.data.db import field_table, metadata
from app.data.db import simulation_read_model_table as views
from app.data.db import simulation_result_table as results
from app.data.db import simulation_table as setups
from app.domain.field import CreateFieldRequest
from app.domain.optimization import OptimizationSettings, OptimizeSimulationRequest
from app.domain.rotation_candidate import SimulationFieldCandidates
from app.domain.simulation import CreateSimulationRequest, UpdateSimulationRequest
from app.services.economics import runner as economics_worker
from app.services.optimization import jobs
from optimizer import orchestrator, preparation, worker


class SimulationSettingsTests(DatabaseTests):
    def setUp(self):
        super().setUp()
        caches.drop(self.engine)
        self.assertNotIn("simulation_field_candidates", metadata.tables)
        metadata.create_all(self.engine, tables=[field_table])
        self.enterContext(patch.object(worker, "prepare", wraps=preparation.prepare))
        self.enterContext(patch.object(worker, "hydrate", wraps=preparation.hydrate))
        self.enterContext(
            patch.object(preparation.candidate_evaluator, "prepare_candidates", return_value=[])
        )
        self.enterContext(
            patch.object(repository, "_registry_contexts_for_imk_ids", return_value={})
        )
        self.enterContext(
            patch.object(repository, "prepare_simulation_field", side_effect=self.generate)
        )
        self.enterContext(
            patch.object(
                preparation.candidate_evaluator,
                "evaluate_with_overrides",
                side_effect=self.evaluate,
            )
        )
        with self.sessions.begin() as session:
            for value in (field("farm-a"), field("farm-b")):
                session.execute(
                    insert(field_table).values(
                        id=value.id, farm_id="farm", data=value.model_dump(mode="json")
                    )
                )

    def chosen(self, variant="1", organic_n=0, planning_years=4):
        value = candidate(100 + organic_n + (100 if variant == "2" else 0), variant)
        value.active_len = 8
        value.continuation_codes = (1,) * (8 - planning_years)
        value.years = value.years[:planning_years]
        for year in value.years:
            year.db_detail = {
                "calculation_inputs": {
                    "afgrodekode": 1,
                    "driftsform": "Konventionel",
                    "jbnr": 4,
                    "mncs": 100,
                },
                "udbytteenhed": "FE/ha",
                "udbytte": 2,
            }
        return value

    def generate(self, value, registry, request, **kwargs):
        values = [
            self.chosen(
                variant, request.godning.org_mineral_n, request.optimization_settings.planning_years
            )
            for variant in ("1", "2")
        ]
        return simulation_store.split_field(
            value.model_dump(mode="json")
        ), SimulationFieldCandidates(field_id=value.id, jbnr=4, candidates=values)

    def evaluate(self, ref, overrides, start_year=1, **kwargs):
        value = self.chosen(ref.variant, kwargs.get("org_mineral_n", 0), kwargs["planning_years"])
        value.start_year = start_year
        value.overrides = overrides
        return value

    def create(self, **kwargs):
        return settings.create(
            "farm",
            CreateSimulationRequest(
                name="New", saedskiftevarianter=["1"], n_norm_procenter=["100"], **kwargs
            ),
            EMAIL,
        )

    def optimize(self, simulation, kind="optimize"):
        request = OptimizeSimulationRequest(expected_revision=simulation.revision, run_id=uuid4())
        accepted = jobs.submit("farm", simulation.id, EMAIL, kind, request)
        worker.execute(simulation.id, accepted.run_id, CONTEXT)
        result = simulation_store.get_result("farm", simulation.id, EMAIL)
        self.assertEqual(result.status, "completed", result.error)
        return result

    def test_creation_does_no_field_or_candidate_work_and_is_idempotent_without_queue(self):
        queries = []

        def observe(conn, cursor, statement, parameters, context, many):
            queries.append(statement)

        event.listen(self.engine, "before_cursor_execute", observe)
        try:
            identity = uuid4()
            with patch.dict("os.environ", {"OPTIMIZER_QUEUE_URL": ""}):
                first = self.create(request_id=identity)
                second = self.create(request_id=identity)
            self.assertEqual(first.id, second.id)
            self.assertFalse(first.fields_initialized)
            self.assertEqual(first.result.status, "not_started")
            self.assertFalse(
                any(
                    "simulation_field_candidates" in query or "field.data" in query
                    for query in queries
                )
            )
            self.queue.send_message.assert_not_called()
        finally:
            event.remove(self.engine, "before_cursor_execute", observe)

    def test_name_does_not_change_revision_but_settings_do_and_round_trip(self):
        created = self.create()
        renamed = settings.update_settings(
            "farm", created.id, UpdateSimulationRequest(expected_revision=0, name="Changed"), EMAIL
        )
        self.assertEqual((renamed.name, renamed.revision), ("Changed", 0))
        options = OptimizationSettings(kind="yearly", excluded_afgrodekoder=[11], db2_swing_pct=20)
        edited = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(expected_revision=0, optimization_settings=options),
            EMAIL,
        )
        self.assertEqual(edited.revision, 1)
        self.assertEqual(edited.optimization_settings, options)
        with self.assertRaises(simulation_store.SetupRevisionConflictError):
            settings.update_settings(
                "farm", created.id, UpdateSimulationRequest(expected_revision=0, name="Lost"), EMAIL
            )

    def test_majs_hoestdato_is_stored_and_counts_as_a_setting(self):
        created = self.create(majs_hoestdato="15/9")
        self.assertEqual(created.majs_hoestdato, "15/9")
        edited = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(expected_revision=0, majs_hoestdato="12/10"),
            EMAIL,
        )
        self.assertEqual((edited.majs_hoestdato, edited.revision), ("12/10", 1))
        self.assertEqual(self.create().majs_hoestdato, "29/9")

    def test_changing_horizon_invalidates_and_reruns_with_the_locked_field(self):
        from app.data import read_model_store
        from app.domain.field import UpdateFieldRequest

        created = self.create(optimization_settings=OptimizationSettings(kind="yearly"))
        first = self.optimize(created, "yearly")
        self.assertEqual(first.response.calendar_years, (2027, 2028, 2029, 2030))
        self.assertEqual(set(first.response.total_db2_by_year), set(range(2027, 2031)))
        chosen = first.response.fields[0]
        simulation_store.update_simulation_field(
            "farm",
            created.id,
            chosen.id,
            UpdateFieldRequest(allowed_rotation_ids=[chosen.rotation_id]),
            EMAIL,
        )
        previous_years = first.response.calendar_years
        for revision, years in [(1, 8), (2, 4)]:
            changed = settings.update_settings(
                "farm",
                created.id,
                UpdateSimulationRequest(
                    expected_revision=revision, optimization_settings={"longSimulation": years == 8}
                ),
                EMAIL,
            )
            self.assertTrue(changed.result.result_outdated)
            self.assertEqual(changed.optimization_settings.kind, "yearly")
            with self.sessions() as session:
                before, _ = read_model_store.build_simulation(session, created.id)
            saved = before["saved_result"]
            summary = read_model_store.simulation_part("farm", created.id, EMAIL, "yearly_summary")
            self.assertEqual(tuple(entry["year"] for entry in summary), previous_years)
            self.assertEqual(saved["response"]["calendar_years"], list(previous_years))
            self.assertEqual(len(saved["economics_statement"]["years"]), len(previous_years))
            self.assertEqual(len(before["crop_area_ranges"][0]["max_ha_by_year"]), years)
            result = self.optimize(changed, "yearly")
            self.assertEqual(result.response.calendar_years, tuple(range(2027, 2027 + years)))
            self.assertEqual(
                set(result.response.total_n_load_by_year), set(range(2027, 2027 + years))
            )
            self.assertEqual(result.response.fields[0].allowed_rotation_ids, [chosen.rotation_id])
            self.assertEqual([len(f.crop_rotation) for f in result.response.fields], [years, years])
            self.assertEqual(result.response.objective_db2, first.response.objective_db2)
            view = read_model_store.get_simulation_view("farm", created.id, EMAIL)["data"]
            self.assertEqual(
                tuple(entry["year"] for entry in view["yearly_summary"]),
                result.response.calendar_years,
            )
            self.assertEqual(len(view["saved_result"]["economics_statement"]["years"]), years)
            previous_years = result.response.calendar_years

    def test_settings_can_be_saved_without_summary_before_optimization(self):
        from app.data import read_model_store

        created = self.create(optimization_settings=OptimizationSettings(db2_swing_pct=10))
        self.optimize(created)
        with self.sessions.begin() as session:
            session.execute(delete(views).where(views.c.simulation_id == created.id))
        fields = repository.list_simulation_fields("farm", created.id, EMAIL)
        edited = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(
                expected_revision=0, optimization_settings={"db2_swing_pct": 20}
            ),
            EMAIL,
        )
        self.assertEqual(edited.revision, 1)
        self.assertEqual(edited.optimization_settings.db2_swing_pct, 20)
        view = read_model_store.get_simulation_view("farm", created.id, EMAIL)
        self.assertEqual(view["status"], "missing")
        self.assertEqual(repository.list_simulation_fields("farm", created.id, EMAIL), fields)
        self.optimize(edited)
        self.assertEqual(
            read_model_store.get_simulation_view("farm", created.id, EMAIL)["status"], "done"
        )

    def test_partial_nested_settings_preserve_unsupplied_values(self):
        created = self.create(
            godning={"mineralsk_andel_pct": 50},
            constraints={"max_fen": 100},
            optimization_settings=OptimizationSettings(excluded_afgrodekoder=[11]),
            vanding={"imk_ids": [7], "afgrode_koder": [1]},
        )
        changed = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(
                expected_revision=0,
                godning={"org_mineral_n": 10},
                constraints={"min_fen": 5},
                optimization_settings={"db2_swing_pct": 30},
                vanding={"afgrode_koder": [11]},
            ),
            EMAIL,
        )
        self.assertEqual(changed.godning.mineralsk_andel_pct, 50)
        self.assertEqual(changed.vanding.imk_ids, [7])
        self.assertEqual(changed.vanding.afgrode_koder, [11])
        self.assertEqual(changed.constraints.max_fen, 100)
        self.assertEqual(changed.optimization_settings.excluded_afgrodekoder, [11])

    def test_legacy_saved_duration_is_ignored_without_invalidating_the_result(self):
        from app.data.db import simulation_table as setups

        created = self.create()
        self.optimize(created)
        with self.sessions.begin() as session:
            data = session.execute(
                select(setups.c.data).where(setups.c.id == created.id)
            ).scalar_one()
            data["optimization_settings"].update(time_limit_seconds=1, timeLimitSeconds=7200)
            session.execute(update(setups).where(setups.c.id == created.id).values(data=data))
        current = repository.get_simulation("farm", created.id, EMAIL)
        self.assertNotIn("time_limit_seconds", current.optimization_settings.model_dump())
        edited = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(
                expected_revision=0, optimization_settings={"timeLimitSeconds": 2}
            ),
            EMAIL,
        )
        self.assertEqual(edited.revision, 0)
        self.assertEqual(edited.result.status, "completed")

    def test_active_run_allows_rename_and_rejects_calculation_and_field_edits(self):
        created = self.create()
        jobs.submit(
            "farm",
            created.id,
            EMAIL,
            "optimize",
            OptimizeSimulationRequest(expected_revision=0, run_id=uuid4()),
        )
        renamed = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(expected_revision=0, name="During run"),
            EMAIL,
        )
        self.assertEqual(renamed.revision, 0)
        with self.assertRaises(simulation_store.SetupRevisionConflictError):
            settings.update_settings(
                "farm",
                created.id,
                UpdateSimulationRequest(expected_revision=0, eea_fdato="30/8"),
                EMAIL,
            )

    def test_run_saves_only_winners_and_rerun_keeps_fields_and_edits(self):
        created = self.create()
        first = self.optimize(created)
        self.assertEqual(first.response.calendar_years, (2027, 2028, 2029, 2030))
        self.assertTrue(all(len(c.years) == 4 for c in first.selected_candidates.values()))
        self.assertEqual(len(first.selected_candidates), 2)
        with self.sessions() as session:
            self.assertFalse(inspect(session.connection()).has_table("simulation_field_candidates"))
            prepared = session.execute(
                select(views.c.prepared).where(views.c.simulation_id == created.id)
            ).scalar_one()
        self.assertNotIn("candidate_sets", prepared)
        ids = [f.id for f in first.response.fields]
        from app.domain.field import UpdateFieldRequest

        simulation_store.update_simulation_field(
            "farm", created.id, ids[0], UpdateFieldRequest(name="Edited"), EMAIL
        )
        current = repository.get_simulation("farm", created.id, EMAIL)
        changed = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(
                expected_revision=current.revision, godning={"org_mineral_n": 10}
            ),
            EMAIL,
        )
        with patch.object(orchestrator, "solve", wraps=orchestrator.solve) as solve:
            second = self.optimize(changed)
        self.assertEqual(
            solve.call_args.kwargs["hint"],
            {a.field_id: a.rotation_id for a in first.response.assignments},
        )
        self.assertEqual([f.id for f in second.response.fields], ids)
        self.assertEqual(second.response.fields[0].name, "Edited")
        self.assertGreater(second.response.objective_db2, first.response.objective_db2)
        self.assertEqual(second.fields_before[0].db2, first.response.fields[0].db2)

    def test_a_simulation_from_before_the_fradragsareal_gets_it_at_its_next_run(self):
        with self.sessions.begin() as session:
            for imk_id, field_id in enumerate(("farm-a", "farm-b"), start=1):
                value = field(field_id).model_copy(update={"imk_id": imk_id})
                session.execute(
                    update(field_table)
                    .where(field_table.c.id == field_id)
                    .values(data=value.model_dump(mode="json"))
                )
        created = self.create()
        first = self.optimize(created)
        # Leave the simulation as one stored before the fradragsareal was kept.
        stored_fields = select(setups.c.fields).where(setups.c.id == created.id)
        result_row = results.c.simulation_id == created.id
        with self.sessions.begin() as session:
            fields = session.execute(stored_fields).scalar_one()
            output = session.execute(select(results.c.output).where(result_row)).scalar_one()
            for stored in (*fields.values(), *output["response"]["fields"]):
                stored.pop("fradragsareal_ha", None)
            session.execute(update(setups).where(setups.c.id == created.id).values(fields=fields))
            session.execute(update(results).where(result_row).values(output=output))
        registry = {imk_id: SimpleNamespace(fradragsareal_ha=0.5) for imk_id in (1, 2)}

        with patch.object(repository, "_registry_contexts_for_imk_ids", return_value=registry):
            second = self.optimize(repository.get_simulation("farm", created.id, EMAIL))

        # 2 ha with 0.5 ha fradragsareal: every figure covers 1.5 ha from this run on.
        self.assertEqual([f.fradragsareal_ha for f in second.response.fields], [0.5, 0.5])
        self.assertEqual(
            [(f.db2, f.n_load) for f in second.response.fields],
            [(f.db2 * 0.75, f.n_load * 0.75) for f in first.response.fields],
        )
        self.assertEqual(
            [(f.fradragsareal_ha, f.db2) for f in second.fields_before],
            [(None, f.db2) for f in first.response.fields],
        )
        with self.sessions() as session:
            stored = session.execute(stored_fields).scalar_one()
        self.assertEqual({value["fradragsareal_ha"] for value in stored.values()}, {0.5})

    def test_fields_added_and_removed_in_a_simulation_are_optimized(self):
        created = self.create()
        kept, dropped = [f.id for f in self.optimize(created).response.fields]
        context = {
            "imk_id": 7,
            "jbnr": 5,
            "goedningsregion": None,
            "oeko": False,
            "kvotegivende": True,
            "fradragsareal_ha": 0,
            "crop_history": {},
            "percolation_by_kategori": None,
            "org_n_topsoil": None,
            "s_soil": None,
        }
        with (
            patch.object(
                repository,
                "_registry_contexts_for_imk_ids",
                return_value={7: SimpleNamespace(_mapping=context, **context)},
            ),
            patch.object(repository, "_soil_data_for_context", return_value=((), 3, 1)),
            patch.object(
                repository, "_historical_years_for_context", return_value=self.chosen().years
            ),
        ):
            [added] = simulation_store.add_simulation_fields(
                "farm", created.id, [CreateFieldRequest(imk_id=7, name="New", area_ha=2)], EMAIL
            )
        simulation_store.remove_simulation_fields("farm", created.id, [dropped], EMAIL)

        second = self.optimize(repository.get_simulation("farm", created.id, EMAIL))

        self.assertEqual([f.id for f in second.response.fields], [kept, added.id])
        self.assertTrue(all(f.rotation_id for f in second.response.fields))

    def test_retry_reuses_initialized_fields_and_captures_settings_before_rename(self):
        created = self.create()
        run = jobs.submit(
            "farm",
            created.id,
            EMAIL,
            "optimize",
            OptimizeSimulationRequest(expected_revision=0, run_id=uuid4()),
        )
        claimed, _, token = __import__("app.data.optimization_store", fromlist=["claim"]).claim(
            created.id, run.run_id
        )
        from app.data import optimization_store

        first = optimization_store.load_snapshot(created.id, run.run_id, token, 0)
        with self.sessions.begin() as session:
            session.execute(field_table.delete())
        second = optimization_store.load_snapshot(created.id, run.run_id, token, 0)
        self.assertEqual([f.id for f in first[1]], [f.id for f in second[1]])
        self.assertEqual(len(first[1]), 2)

    def test_crop_rules_follow_field_ids_on_capture_retry_copy_and_removal(self):
        from app.data import optimization_store

        crop_rule = {"mode": "blacklist", "afgrodeKoder": [2]}
        sim = self.create(optimization_settings={"fieldCropRules": {"farm-a": crop_rule}})
        run = jobs.submit(
            "farm", sim.id, EMAIL, "optimize",
            OptimizeSimulationRequest(expected_revision=0, run_id=uuid4()),
        )
        _, _, token = optimization_store.claim(sim.id, run.run_id)
        for _attempt in range(2):
            snapshot, fields, _, _ = optimization_store.load_snapshot(sim.id, run.run_id, token, 0)
            [target] = [f for f in fields if f.name == "farm-a"]
            self.assertNotEqual(target.id, "farm-a")
            self.assertEqual(set(snapshot.optimization_settings.field_crop_rules), {target.id})
        optimization_store.finish(sim.id, run.run_id, token, 0, error={"code": "INFEASIBLE"})
        copied = self.create(copy_from=sim.id)
        [copied_id] = copied.optimization_settings.field_crop_rules
        self.assertNotEqual(target.id, copied_id)
        copied_field = repository.get_simulation_field("farm", copied.id, copied_id, EMAIL)
        self.assertEqual(copied_field.name, "farm-a")
        with self.assertRaisesRegex(ValueError, "Ukendte marker"):
            settings.update_settings(
                "farm", copied.id, UpdateSimulationRequest(
                    expected_revision=copied.revision,
                    optimization_settings={"fieldCropRules": {target.id: crop_rule}},
                ), EMAIL,
            )
        simulation_store.remove_simulation_fields("farm", copied.id, [copied_id], EMAIL)
        current = repository.get_simulation("farm", copied.id, EMAIL)
        self.assertEqual(current.optimization_settings.field_crop_rules, {})

    def test_patch_crop_rules_for_multiple_fields(self):
        from fastapi.testclient import TestClient

        from app.auth import AuthenticatedUser, current_user
        from app.main import app

        path = f"/api/v0/farms/farm/simulations/{self.create().id}"
        rules = {
            "farm-a": {"mode": "blacklist", "afgrodeKoder": [2]},
            "farm-b": {"mode": "whitelist", "afgrodeKoder": [1, 3]},
        }
        with patch.dict(
            app.dependency_overrides, {current_user: lambda: AuthenticatedUser(email=EMAIL)}
        ):
            client = TestClient(app)
            for revision, expected in enumerate((rules, {"farm-b": rules["farm-b"]}, {})):
                response = client.patch(path, json={
                    "expectedRevision": revision,
                    "optimizationSettings": {"fieldCropRules": expected},
                })
                self.assertEqual(response.status_code, 200, response.text)
                self.assertEqual(response.json()["revision"], revision + 1)
                saved = client.get(path).json()["optimizationSettings"]
                self.assertEqual(
                    saved["fieldCropRules"],
                    {key: {**rule, "saedskiftevarianter": None} for key, rule in expected.items()},
                )

    def test_rules_of_removed_farm_fields_are_dropped_but_new_ids_must_exist(self):
        rule = {"mode": "blacklist", "afgrodeKoder": [2]}
        other = {"mode": "blacklist", "afgrodeKoder": [3]}
        both = {"farm-a": rule, "farm-b": rule}
        sim = self.create(optimization_settings={"fieldCropRules": both})
        repository.detach_field("farm", "farm-b", EMAIL)

        copied = self.create(copy_from=sim.id)
        self.assertEqual(set(copied.optimization_settings.field_crop_rules), {"farm-a"})
        with self.assertRaisesRegex(ValueError, "Ukendte marker"):
            self.create(
                copy_from=sim.id, optimization_settings={"fieldCropRules": {"farm-b": rule}}
            )

        def update(revision, rules):
            return settings.update_settings(
                "farm", sim.id, UpdateSimulationRequest(
                    expected_revision=revision, optimization_settings={"fieldCropRules": rules},
                ), EMAIL,
            )

        edited = update(sim.revision, {"farm-a": other, "farm-b": rule})
        self.assertEqual(set(edited.optimization_settings.field_crop_rules), {"farm-a"})
        with self.assertRaisesRegex(ValueError, "Ukendte marker"):
            update(edited.revision, {"farm-a": other, "farm-c": rule})

    def test_changing_a_crop_rule_rebuilds_the_crop_area_ranges(self):
        from app.data import read_model_store

        created = self.create()
        self.optimize(created)
        before = read_model_store.get_simulation_view("farm", created.id, EMAIL)
        target = repository.list_simulation_fields("farm", created.id, EMAIL)[0]
        codes = [value["afgrode_kode"] for value in before["data"]["crop_area_ranges"]]
        settings.update_settings(
            "farm", created.id, UpdateSimulationRequest(
                expected_revision=before["simulation"].revision,
                optimization_settings={
                    "fieldCropRules": {target.id: {"mode": "blacklist", "afgrodeKoder": codes}}
                },
            ), EMAIL,
        )
        after = read_model_store.get_simulation_view("farm", created.id, EMAIL)
        self.assertEqual(after["status"], "done")
        self.assertEqual(
            [(v["afgrode_kode"], v["max_average_ha"]) for v in after["data"]["crop_area_ranges"]],
            [(1, 2.0)],
        )

    def test_changing_the_small_field_rule_rebuilds_the_crop_area_ranges(self):
        from app.data import read_model_store

        created = self.create()
        self.optimize(created)
        before = read_model_store.get_simulation_view("farm", created.id, EMAIL)
        codes = [value["afgrode_kode"] for value in before["data"]["crop_area_ranges"]]
        revision = before["simulation"].revision
        for limit, expected in ((2, before["data"]["crop_area_ranges"]), (2.5, [])):
            with self.subTest(limit=limit):
                revision = settings.update_settings(
                    "farm", created.id, UpdateSimulationRequest(
                        expected_revision=revision,
                        optimization_settings={
                            "smallFieldRule": {"areaBelowHa": limit, "afgrodeKoder": codes}
                        },
                    ), EMAIL,
                ).revision
                after = read_model_store.get_simulation_view("farm", created.id, EMAIL)
                self.assertEqual(after["status"], "done")
                self.assertEqual(after["data"]["crop_area_ranges"], expected)

    def test_copied_fields_keep_the_field_rules_and_the_small_field_rule(self):
        source = self.create()
        self.optimize(source)
        [first, *_] = repository.list_simulation_fields("farm", source.id, EMAIL)
        settings.update_settings(
            "farm",
            source.id,
            UpdateSimulationRequest(
                expected_revision=repository.get_simulation("farm", source.id, EMAIL).revision,
                optimization_settings={
                    "fieldCropRules": {
                        first.id: {
                            "mode": "blacklist",
                            "afgrodeKoder": [2],
                            "exemptFromSmallFieldRule": True,
                        }
                    },
                    "smallFieldRule": {"areaBelowHa": 2, "afgrodeKoder": [3]},
                },
            ),
            EMAIL,
        )
        target = self.create()

        ids = settings.copy_fields("farm", target.id, source.id, EMAIL)

        copied = repository.get_simulation("farm", target.id, EMAIL).optimization_settings
        self.assertEqual(list(copied.field_crop_rules), [ids[first.id]])
        self.assertTrue(copied.field_crop_rules[ids[first.id]].exempt_from_small_field_rule)
        self.assertEqual(copied.small_field_rule.area_below_ha, 2)

    def test_economics_reprices_only_chosen_results_atomically(self):
        created = self.create()
        original = self.optimize(created)
        with self.sessions() as session:
            previous = deepcopy(
                session.execute(
                    select(results.c.output).where(results.c.simulation_id == created.id)
                ).scalar_one()
            )
        from app.data import economics_recalculation_store
        from app.domain.economics import RecalculateEconomicsRequest

        _, job = economics_recalculation_store.submit(
            "farm",
            created.id,
            RecalculateEconomicsRequest(
                expected_revision=0, request_id=uuid4(), refresh_from_module=False
            ),
            EMAIL,
        )

        def price(**inputs):
            return {
                "db": 500,
                "udbytteenhed": "FE/ha",
                "udbytte": 3,
                "calculation_inputs": {k: v for k, v in inputs.items() if k != "economics_key"},
            }

        with (
            patch("app.services.economics.recalculation.calculate_db", side_effect=price),
            patch.object(
                repository, "prepare_simulation_field", side_effect=AssertionError("No generation")
            ),
            patch.object(worker, "run_optimization", side_effect=AssertionError("No optimization")),
            patch.object(
                preparation.candidate_evaluator,
                "evaluate_with_overrides",
                side_effect=AssertionError("No nitrogen calculation"),
            ),
        ):
            economics_worker.execute(job, CONTEXT)
        current = repository.list_simulation_fields("farm", created.id, EMAIL)
        for old, new in zip(original.response.fields, current, strict=True):
            self.assertEqual(
                (old.rotation_id, old.n_load, old.leaching),
                (new.rotation_id, new.n_load, new.leaching),
            )
            self.assertEqual(new.db2, 1000)
            self.assertEqual(new.fen, 6)
        with self.sessions() as session:
            self.assertEqual(
                session.execute(
                    select(results.c.output).where(results.c.simulation_id == created.id)
                ).scalar_one(),
                previous,
            )
            self.assertFalse(inspect(session.connection()).has_table("simulation_field_candidates"))

    def test_yearly_runs_also_persist_no_alternatives(self):
        created = self.create(optimization_settings=OptimizationSettings(kind="yearly"))
        result = self.optimize(created, "yearly")
        self.assertEqual(result.kind, "yearly")
        with self.sessions() as session:
            self.assertFalse(inspect(session.connection()).has_table("simulation_field_candidates"))

    def test_locked_choice_is_recalculated_and_conflicts_preserve_previous_result(self):
        from app.domain.field import UpdateFieldRequest

        created = self.create()
        previous = self.optimize(created)
        chosen = previous.response.fields[0]
        simulation_store.update_simulation_field(
            "farm",
            created.id,
            chosen.id,
            UpdateFieldRequest(allowed_rotation_ids=[chosen.rotation_id]),
            EMAIL,
        )
        changed = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(expected_revision=1, godning={"org_mineral_n": 10}),
            EMAIL,
        )
        recalculated = self.optimize(changed)
        self.assertEqual(recalculated.response.fields[0].rotation_id, chosen.rotation_id)
        self.assertGreater(recalculated.response.fields[0].db2, chosen.db2)
        conflicting = settings.update_settings(
            "farm",
            created.id,
            UpdateSimulationRequest(expected_revision=2, saedskiftevarianter=["9"]),
            EMAIL,
        )
        accepted = jobs.submit(
            "farm",
            created.id,
            EMAIL,
            "optimize",
            OptimizeSimulationRequest(expected_revision=conflicting.revision, run_id=uuid4()),
        )
        worker.execute(created.id, accepted.run_id, CONTEXT)
        failed = simulation_store.get_result("farm", created.id, EMAIL)
        self.assertEqual(failed.error.code, "INFEASIBLE")
        self.assertEqual(failed.response, recalculated.response)
        current = repository.get_simulation_field("farm", created.id, chosen.id, EMAIL)
        self.assertEqual(current.allowed_rotation_ids, [chosen.rotation_id])

    def test_244_field_result_size_is_independent_of_181_alternatives_per_field(self):
        import time
        import tracemalloc

        with self.sessions.begin() as session:
            session.execute(field_table.delete())
            for index in range(244):
                value = field(f"benchmark-{index}")
                session.execute(
                    insert(field_table).values(
                        id=value.id, farm_id="farm", data=value.model_dump(mode="json")
                    )
                )

        def generate(value, registry, request, **kwargs):
            return simulation_store.split_field(
                value.model_dump(mode="json")
            ), SimulationFieldCandidates(
                field_id=value.id,
                jbnr=4,
                candidates=[self.chosen(str(index)) for index in range(1, 182)],
            )

        created = self.create()
        tracemalloc.start()
        started = time.monotonic()
        try:
            with patch.object(repository, "prepare_simulation_field", side_effect=generate):
                self.optimize(created)
            seconds = time.monotonic() - started
            _, peak = tracemalloc.get_traced_memory()
        finally:
            tracemalloc.stop()
        with self.sessions() as session:
            output = session.execute(
                select(results.c.output).where(results.c.simulation_id == created.id)
            ).scalar_one()
            self.assertFalse(inspect(session.connection()).has_table("simulation_field_candidates"))
        size = len(__import__("json").dumps(output).encode())
        self.assertEqual(len(output["selected_candidates"]), 244)
        self.assertLess(size, 2_000_000)
        print(
            f"244-field benchmark: 44,164 transient alternatives; result_bytes={size}; "
            f"peak_python_bytes={peak}; seconds={seconds:.2f}; candidate_table=absent"
        )
