"""Transient candidates. Only selected evaluations cross the persistence boundary."""

from dataclasses import dataclass
from dataclasses import field as dataclass_field
from functools import cache

from app.data import repository, simulation_store
from app.data.optimizer_inputs import (
    optimizer_input,
    parse_optimizer_input,
    with_husdyrgodning_ton,
    with_udnyttet_n,
)
from app.domain.optimization import OptimizationInfeasibleError
from app.domain.rotation_candidate import RotationCandidateEvaluation
from app.domain.saedskifte import RotationDefinitionError
from app.domain.simulation import (
    CreateSimulationRequest,
    OptimizationConstraints,
    active_husdyrgodning_ton_limits,
)
from app.services.optimization.crop_intervals import (
    compatible_shifts,
    describe_conflict,
    interval_conflicts,
    shifted_plan_codes,
)
from app.services.rotations import afgroede_normer, saedskifte_library
from app.services.rotations.custom import simulation_scope, with_simulation_rotations
from app.services.scenario import candidate_evaluator
from optimizer.deadline import check_deadline
from optimizer.stop import check_stop


@dataclass
class PreparedSnapshot:
    simulation: object
    fields: list
    candidates: list
    contexts: dict
    setup_fields: dict
    fields_before: list | None = None
    # What the run should tell the user afterwards: locked marker whose own
    # sædskifte breaks the afgrødeafstand rules.
    warnings: list = dataclass_field(default_factory=list)

    def __iter__(self):
        yield self.simulation
        yield self.fields
        yield self.candidates

    def __getitem__(self, index):
        return (self.simulation, self.fields, self.candidates)[index]


def compact_candidates(simulation, full):
    """The solver's input for one mark, with the yearly figures its limits need.

    That is the utilised N when the farm has an N ceiling, and the tonnes of
    husdyrgødning when the farm's tonnes are limited.
    """
    compact = optimizer_input(full)
    if simulation.godning.oeko_n_loft_kg_ha is not None:
        with_udnyttet_n(compact, full)
    if active_husdyrgodning_ton_limits(simulation) != (None, None):
        with_husdyrgodning_ton(compact, full)
    return parse_optimizer_input(compact)


@with_simulation_rotations
def prepare(simulation, fields, setup_fields, contexts, *, yearly=False):
    simulation.constraints = simulation_store.merge_constraints(
        OptimizationConstraints(),
        simulation.constraints,
        len(fields),
    )
    request = CreateSimulationRequest.model_validate(
        {
            **simulation.model_dump(mode="json"),
            "saedskiftevarianter": simulation.rotation_saedskiftevarianter,
            "n_norm_procenter": simulation.rotation_n_norm_procenter,
        }
    )
    excluded = frozenset(simulation.optimization_settings.excluded_afgrodekoder)

    @cache
    def candidates_for(saedskiftevarianter):
        return tuple(
            item
            for item in candidate_evaluator.prepare_candidates(
                saedskiftevarianter,
                request.n_norm_procenter,
                request.tidlig_saaning,
                request.mellemafgrode,
                request.efterafgrode,
            )
            if excluded.isdisjoint(position[0] for position in item.rotation[:item.active_len])
        )

    prepared = candidates_for(tuple(request.saedskiftevarianter))

    @cache
    def eligible_rotations(rule):
        if rule is None:
            return prepared
        listed = (
            prepared
            if rule.saedskiftevarianter is None
            else candidates_for(
                tuple(v for v in request.saedskiftevarianter if v in rule.saedskiftevarianter)
            )
        )
        return tuple(
            item for item in listed
            if rule.allows(
                (position[0] for position in item.rotation[:item.active_len]),
                item.ref.saedskiftevariant,
            )
        )

    interval_rules = tuple(simulation.constraints.crop_interval_rules)

    rows, computed_fields, computed_setups = [], [], {}
    conflicts = []
    warnings: list[str] = []
    for field in fields:
        check_stop()
        check_deadline()
        registry = repository.saved_registry_context(contexts.get(field.id))
        crop_history = (
            dict(registry.crop_history or {})
            if registry is not None and getattr(registry, "crop_history", None)
            else {}
        )
        rule = simulation.optimization_settings.crop_rule_for(field)
        eligible = eligible_rotations(rule)
        # A locked mark keeps the user's own sædskifte whatever the
        # afgrødeafstand rules say; it is only warned about below.
        kept, shifted, too_close = (
            (eligible, (), ())
            if field.allowed_rotation_ids
            else _by_interval_rules(eligible, crop_history, interval_rules)
        )
        setup, full = repository.prepare_simulation_field(
            field,
            registry,
            request,
            prepared=kept,
            economics_key=simulation.economics_snapshot.overrides.cache_key(),
        )
        previous = setup_fields.get(field.id, {})
        args = candidate_evaluator.evaluation_args(
            simulation, field.imk_id, full.jbnr, full.real_history,
            repository._soil_data_for_context(registry),
        )
        # A sædskifte that only keeps the afgrødeafstand from another start
        # year is offered from that year, as its own candidate.
        for item, shift in shifted:
            check_deadline()
            moved = candidate_evaluator.evaluate_with_overrides(
                item.ref, [], start_year=shift, crop_rule=rule, **args
            )
            if moved is not None:
                full = simulation_store.merge_candidates(full, moved.model_dump(mode="json"))
        for key in ("manual_candidate", "fixed_candidate"):
            value = previous.get(key)
            if not value or (
                value["ref"]["saedskiftevariant"] == "permanent" and not value.get("base_ref")
            ):
                continue
            old = RotationCandidateEvaluation.model_validate(value)
            source = old.base_ref or old.ref
            if source.saedskiftevariant != "permanent" and (
                source.saedskiftevariant not in simulation.rotation_saedskiftevarianter
                or source.n_norm_pct not in simulation.rotation_n_norm_procenter
            ):
                if key == "fixed_candidate" and field.allowed_rotation_ids:
                    conflicts.append(field.name)
                continue
            # On an unlocked mark the old edit is one option among the
            # others, so it must keep the afgrødeafstand like them; the
            # yearly run checks every start year itself. A locked mark keeps
            # its choice and is warned about below.
            unlocked = not field.allowed_rotation_ids
            try:
                updated = candidate_evaluator.evaluate_with_overrides(
                    source,
                    old.overrides,
                    start_year=old.start_year,
                    crop_rule=None if yearly and old.overrides and unlocked else rule,
                    interval_rules=interval_rules if unlocked and not yearly else (),
                    crop_history=crop_history,
                    **args,
                )
            except RotationDefinitionError:
                if field.allowed_rotation_ids:
                    conflicts.append(field.name)
                continue
            if updated is not None:
                setup[key] = updated.model_dump(mode="json")
                full = simulation_store.merge_candidates(full, setup[key])
            elif (rule or interval_rules) and key == "manual_candidate":
                # Keep the edit for a later run if the restriction is removed.
                setup[key] = value
        if field.allowed_rotation_ids:
            selected = next(
                (c for c in full.candidates if c.ref.to_id() == field.rotation_id), None
            )
            if selected is None:
                conflicts.append(field.name)
            elif selected.ref.saedskiftevariant != "permanent" and any(
                code in simulation.optimization_settings.excluded_afgrodekoder
                for code in selected.rotation_codes
            ):
                conflicts.append(field.name)
            else:
                # The user's own choice stands; the run only says that it
                # breaks the afgrødeafstand.
                breaches = interval_conflicts(selected.rotation_codes, crop_history, interval_rules)
                if breaches:
                    warnings.append(
                        f"Marken {field.name} er låst til et sædskifte, der ikke holder "
                        f"afgrødeafstanden: {_describe(breaches)}."
                    )
                setup["fixed_candidate"] = selected.model_dump(mode="json")
                setup["allowed_rotation_ids"] = field.allowed_rotation_ids
                setup["fixed"] = {
                    "crop_rotation": [y.year.model_dump(mode="json") for y in selected.years],
                    "rotation_id": selected.ref.to_id(),
                    **repository._candidate_figures(field, selected),
                }
        elif rule and not full.candidates and not too_close:
            raise OptimizationInfeasibleError(
                f"Marken {field.name} har ingen sædskifter, som markens begrænsninger tillader."
            )
        elif not full.candidates and too_close:
            # No start year of any chosen sædskifte keeps the rules on this
            # mark, so the run cannot go on; say which crops are too close.
            raise OptimizationInfeasibleError(
                f"Marken {field.name} har intet sædskifte, der holder afgrødeafstanden, "
                f"heller ikke med et andet startår: {_describe(too_close)}. "
                "Lemp reglen under Grænser, vælg flere sædskifter, eller lås marken."
            )
        # Old valuations and winners are historical outputs, never new alternatives.
        setup.pop("economics_candidate", None)
        setup.pop("economics_pick", None)
        computed_setups[field.id] = {**setup, "calculation_context": contexts.get(field.id)}
        computed_fields.append(
            simulation_store.project_fields(
                {field.id: setup},
                [field.id],
                None,
            )[0]
        )
        rows.append(compact_candidates(simulation, full))
        del full
    if conflicts:
        raise OptimizationInfeasibleError(
            "Disse marker er låst til valg, der ikke passer til indstillingerne: "
            + ", ".join(dict.fromkeys(conflicts))
            + ". Ret indstillingerne eller lås markerne op."
        )
    return PreparedSnapshot(
        simulation,
        computed_fields,
        rows,
        contexts,
        computed_setups,
        fields,
        warnings=warnings,
    )


def _cycle_len(item) -> int:
    """The library rotation's own length; the prepared rotation is cycled out to eight."""
    try:
        raw = saedskifte_library.get_raw_rotation(item.ref.saedskiftevariant, item.ref.variant)
    except (KeyError, RotationDefinitionError):
        return item.active_len
    return saedskifte_library.rotation_active_len(raw) or item.active_len


def _by_interval_rules(prepared, crop_history, interval_rules):
    """Sort prepared rotations by the afgrødeafstand rules against this mark's history.

    Returns the rotations that keep the rules from start year 1, those that
    keep them from another start year (with that year), and the breaches at
    start year 1 of the rotations no start year can save, as the reason to
    tell the user when nothing is left.
    """
    if not interval_rules:
        return prepared, (), ()
    kept, shifted, too_close = [], [], []
    for item in prepared:
        cycle_len = _cycle_len(item)
        # One cycle of the sædskifte; the prepared rotation repeats it out to eight.
        codes = [position[0] for position in item.rotation[:cycle_len]]
        shifts = compatible_shifts(codes, cycle_len, crop_history, interval_rules)
        if 1 in shifts:
            kept.append(item)
        elif shifts:
            shifted.append((item, shifts[0]))
        else:
            too_close.extend(
                interval_conflicts(shifted_plan_codes(codes, 1), crop_history, interval_rules)
            )
    return tuple(kept), tuple(shifted), tuple(too_close)


def _describe(breaches) -> str:
    names = afgroede_normer.crop_names_from_normer()
    seen = dict.fromkeys(describe_conflict(breach, names) for breach in breaches)
    return "; ".join(list(seen)[:3])


def hydrate(snapshot, selected):
    with simulation_scope(snapshot.simulation):
        return _hydrate(snapshot, selected)


def _hydrate(snapshot, selected):
    result = {}
    rows = {row.field_id: row for row in snapshot.candidates}
    imk_ids = {field.id: field.imk_id for field in snapshot.fields}
    for field_id, candidate in selected.items():
        check_deadline()
        if candidate.ref.saedskiftevariant == "permanent":
            result[field_id] = RotationCandidateEvaluation.model_validate(
                snapshot.setup_fields[field_id]["fixed_candidate"],
            )
            continue
        registry = repository.saved_registry_context(snapshot.contexts.get(field_id))
        row = rows[field_id]
        value = candidate_evaluator.evaluate_with_overrides(
            candidate.base_ref or candidate.ref,
            candidate.overrides,
            start_year=candidate.start_year,
            **candidate_evaluator.evaluation_args(
                snapshot.simulation, imk_ids[field_id], row.jbnr, row.real_history,
                repository._soil_data_for_context(registry),
            ),
        )
        if value is None:
            raise ValueError("Selected rotation could not be reconstructed")
        if abs(value.avg_db_kr_ha - candidate.avg_db_kr_ha) > 0.00001:
            raise ValueError("Selected rotation changed during calculation")
        result[field_id] = value
    return result
