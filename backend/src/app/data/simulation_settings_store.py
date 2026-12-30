"""Small simulation writes; calculation belongs exclusively to the optimizer."""

from copy import deepcopy
from datetime import UTC, datetime
from uuid import NAMESPACE_URL, uuid4, uuid5

from sqlalchemy import insert, select, update

from app.data import (
    creation_store,
    economics_store,
    farm_copy_store,
    read_model_store,
    repository,
    saedskifte_store,
    simulation_store,
)
from app.data.db import field_table
from app.data.db import optimization_run_table as runs
from app.data.db import simulation_table as setups
from app.domain.creation import CreationConflictError
from app.domain.simulation import Simulation
from app.services.rotations import custom

REQUEST_TO_SETUP = {
    "saedskiftevarianter": "rotation_saedskiftevarianter",
    "n_norm_procenter": "rotation_n_norm_procenter",
}
# What names a simulation or tells its state, as opposed to what it is calculated with.
NOT_CALCULATION_SETTINGS = {
    "id",
    "name",
    "created_at",
    "revision",
    "result",
    "creation_status",
    "economics_recalculation_failed",
    "comparison_availability",
    "rotation_groups",
}


def require_idle(session, simulation_id):
    status = session.execute(
        select(runs.c.status)
        .where(runs.c.simulation_id == simulation_id, runs.c.is_latest)
        .with_for_update()
    ).scalar_one_or_none()
    if status in ("queued", "in_progress"):
        raise simulation_store.SetupRevisionConflictError(
            "Optimeringen er i gang. Vent med at ændre indstillingerne, til den er færdig."
        )


def _validate_rule_fields(session, farm_id, rules, field_order, stored=()):
    if not rules:
        return rules
    if field_order is None:
        field_order = session.scalars(
            select(field_table.c.id).where(
                field_table.c.farm_id == farm_id, field_table.c.id.in_(rules)
            )
        )
    unknown = rules.keys() - set(field_order)
    if new := unknown - set(stored):
        raise ValueError("Ukendte marker i afgrødereglerne: " + ", ".join(sorted(new)))
    return {key: rule for key, rule in rules.items() if key not in unknown}


def create(farm_id, request, email):
    request_id = str(request.request_id or uuid4())
    simulation_id = str(uuid5(NAMESPACE_URL, f"plantperform:simulation:{farm_id}:{request_id}"))
    with repository.SessionLocal.begin() as session:
        if not repository._farm_editor_exists(session, farm_id, email):
            return None
        existing = simulation_store._get_simulation(session, farm_id, simulation_id, email)
        if existing is not None:
            return existing
        rotation_groups = saedskifte_store.resolve_selected(
            session, request.saedskiftevarianter, email=email
        )
        with (
            custom.rotation_scope(rotation_groups, request.godning.driftsform),
            custom.measure_scope(
                request.tidlig_saaning, request.mellemafgrode, request.efterafgrode
            ),
        ):
            custom.check_expansion(request.saedskiftevarianter, request.n_norm_procenter)
        snapshot = economics_store.resolve_snapshot(session, request.economics_module_id, email)
        module_id = snapshot.source_id
        captured = None
        if request.copy_from is not None:
            captured = _locked_copy_source(session, farm_id, request.copy_from)
            if captured.economics_module_id == module_id:
                # The copied figures are priced with it, so the copy keeps it too.
                snapshot = captured.economics_snapshot
        # A source without fields of its own follows the farm, and so does its copy.
        copies_fields = captured is not None and captured.fields_initialized
        rules = request.optimization_settings.field_crop_rules
        inherited = (
            captured is not None
            and "field_crop_rules" not in request.optimization_settings.model_fields_set
        )
        if inherited:
            rules = captured.optimization_settings.field_crop_rules
        source_fields = None
        if rules and copies_fields:
            source_fields = session.scalar(
                select(setups.c.field_order).where(setups.c.id == request.copy_from)
            )
        rules = _validate_rule_fields(
            session, farm_id, rules, source_fields, rules if inherited else ()
        )
        settings = request.model_dump(
            mode="json",
            exclude={
                "request_id",
                "optimize_on_create",
                "economics_module_id",
                "copy_from",
            },
        )
        settings = {REQUEST_TO_SETUP.get(key, key): value for key, value in settings.items()}
        simulation = Simulation(
            **settings,
            id=simulation_id,
            farm_id=farm_id,
            created_at=datetime.now(UTC).isoformat(),
            fields_initialized=copies_fields,
            economics_module_id=module_id,
            economics_snapshot=snapshot,
        )
        simulation.optimization_settings.field_crop_rules = rules
        copied_field_ids = {}
        if copies_fields:
            # Compare in the source field IDs before assigning the copy's own IDs.
            outdated = _calculation_settings(simulation) != _calculation_settings(captured)
            copied_field_ids = {key: str(uuid4()) for key in rules}
            simulation.optimization_settings.field_crop_rules = {
                copied_field_ids[key]: rule for key, rule in rules.items()
            }
        session.execute(
            insert(setups).values(
                id=simulation_id,
                farm_id=farm_id,
                data=simulation.model_dump(
                    mode="json",
                    exclude={
                        "creation_status",
                        "economics_recalculation_failed",
                        "result",
                        "revision",
                    },
                ),
                creation_status="done",
                fields={},
                field_order=[],
            )
        )
        if copies_fields:
            farm_copy_store.copy_simulation_contents(
                session,
                request.copy_from,
                simulation_id,
                farm_id,
                outdated=outdated,
                field_ids=copied_field_ids,
            )
            read_model_store.refresh_simulation_view(session, simulation_id)
            return simulation_store._get_simulation(session, farm_id, simulation_id, email)
        # A settings-only simulation does not require display preparation.
        read_model_store.publish_simulation(
            session,
            simulation_id,
            0,
            {
                "fields": [],
                "field_years": {},
                "yearly_summary": [],
                "crop_area_ranges": [],
                "saved_result": None,
                "comparison_availability": {"kind": "uncalculated"},
            },
            {"version": 3, "contributions": {}},
        )
        return simulation


def _locked_copy_source(session, farm_id, source_id) -> Simulation:
    """The simulation being copied, locked so all of it is read as one state."""
    data = session.execute(
        select(setups.c.data)
        .where(setups.c.id == source_id, setups.c.farm_id == farm_id)
        .with_for_update()
    ).scalar_one_or_none()
    if data is None:
        raise CreationConflictError("Simuleringen, der skal kopieres, findes ikke længere.")
    return Simulation.model_validate(data)


def _calculation_settings(simulation) -> dict:
    settings = simulation.model_dump(mode="json", exclude=NOT_CALCULATION_SETTINGS)
    # The N-norm levels are a set: a copy sends them sorted, not in the order picked.
    settings["rotation_n_norm_procenter"] = sorted(settings["rotation_n_norm_procenter"])
    return settings


# A copied mark keeps its data and captured context, never another scenarie's choice.
UNCOPIED_FIELD_KEYS = ("manual_candidate", "fixed_candidate", "fixed", "economics_candidate")


def copy_fields(farm_id, simulation_id, source_id, email) -> dict[str, str] | None:
    """Give a new simulation the marker of another, with their captured contexts.

    Normally a simulation captures the farm's marker on its first optimization.
    A simulation made from another one (a Kvotehandel trade) starts from that
    one's marker instead, so the same registry/soil context is used and each
    mark can be given a rotation before the first run. Locks and manual choices
    are left out. Returns the source mark id -> the new mark id, or None when
    either simulation is missing or the new one already has marker.
    """
    with repository.SessionLocal.begin() as session:
        if not repository._farm_editor_exists(session, farm_id, email):
            return None
        rows = {
            row.id: row
            for row in session.execute(
                select(setups.c.id, setups.c.data, setups.c.fields, setups.c.field_order)
                .where(setups.c.farm_id == farm_id, setups.c.id.in_((simulation_id, source_id)))
                .with_for_update()
            )
        }
        target, source = rows.get(simulation_id), rows.get(source_id)
        if target is None or source is None or target.data.get("fields_initialized", True):
            return None
        ids = {old: str(uuid4()) for old in source.field_order}
        fields = {}
        for old, new in ids.items():
            field = {
                key: deepcopy(value)
                for key, value in source.fields[old].items()
                if key not in UNCOPIED_FIELD_KEYS
            }
            fields[new] = {**field, "id": new, "allowed_rotation_ids": []}
        data = {**target.data, "fields_initialized": True}
        source_settings = source.data.get("optimization_settings", {})
        source_rules = source_settings.get("field_crop_rules", {})
        small_rule = source_settings.get("small_field_rule")
        if source_rules or small_rule:
            data["optimization_settings"] = {
                **data.get("optimization_settings", {}),
                "field_crop_rules": {ids[key]: rule for key, rule in source_rules.items()},
                "small_field_rule": small_rule,
            }
        session.execute(
            update(setups)
            .where(setups.c.id == simulation_id)
            .values(
                fields=fields,
                field_order=list(ids.values()),
                data=data,
            )
        )
        return ids


def update_settings(farm_id, simulation_id, request, email):
    with repository.SessionLocal.begin() as session:
        if not repository._farm_editor_exists(session, farm_id, email):
            return None
        row = session.execute(
            select(setups)
            .where(
                setups.c.id == simulation_id,
                setups.c.farm_id == farm_id,
            )
            .with_for_update()
        ).first()
        if row is None:
            return None
        if row.revision != request.expected_revision:
            raise simulation_store.SetupRevisionConflictError(
                "Simuleringen er ændret. Genindlæs den."
            )
        patch = request.model_dump(mode="json", exclude_unset=True, exclude={"expected_revision"})
        patch = {REQUEST_TO_SETUP.get(key, key): value for key, value in patch.items()}
        if "economics_module_id" in patch:
            patch["economics_module_id"] = economics_store.resolve_snapshot(
                session,
                patch["economics_module_id"],
                email,
            ).source_id
        current = Simulation.model_validate(row.data).model_dump(mode="json")
        fields_initialized = row.data.get("fields_initialized", True)
        if "field_crop_rules" in patch.get("optimization_settings", {}):
            patch["optimization_settings"]["field_crop_rules"] = _validate_rule_fields(
                session,
                farm_id,
                patch["optimization_settings"]["field_crop_rules"],
                row.field_order if fields_initialized else None,
                current["optimization_settings"]["field_crop_rules"],
            )
        if "rotation_saedskiftevarianter" in patch:
            saedskifte_store.resolve_selected(
                session,
                patch["rotation_saedskiftevarianter"],
                email=email,
                existing=current["rotation_saedskiftevarianter"],
            )
        # PATCH updates nested settings too; omitted values keep their saved meaning.
        for key in ("constraints", "godning", "optimization_settings", "vanding"):
            if key in patch:
                patch[key] = {**current[key], **patch[key]}
        changed = {key: value for key, value in patch.items() if value != current.get(key)}
        if not changed:
            return simulation_store._get_simulation(session, farm_id, simulation_id, email)
        calculations_changed = bool(changed.keys() - {"name"})
        if calculations_changed:
            creation_store.require_ready(session, simulation_id)
            require_idle(session, simulation_id)
        data = {**row.data, **changed}
        resolved = Simulation.model_validate(data)
        rotation_groups = saedskifte_store.resolve_selected(
            session, resolved.rotation_saedskiftevarianter
        )
        with (
            custom.rotation_scope(rotation_groups, resolved.godning.driftsform),
            custom.measure_scope(
                resolved.tidlig_saaning, resolved.mellemafgrode, resolved.efterafgrode
            ),
        ):
            custom.check_expansion(
                resolved.rotation_saedskiftevarianter, resolved.rotation_n_norm_procenter
            )
        session.execute(update(setups).where(setups.c.id == simulation_id).values(data=data))
        if calculations_changed:
            simulation_store.invalidate(session, simulation_id)
        if (
            fields_initialized
            and "optimization_settings" in changed
            and any(
                changed["optimization_settings"][key] != current["optimization_settings"][key]
                for key in ("field_crop_rules", "small_field_rule")
            )
        ):
            read_model_store.refresh_simulation_view(session, simulation_id)
        return simulation_store._get_simulation(session, farm_id, simulation_id, email)


def recover_creation(farm_id, simulation_id, email, *, expected_revision=None):
    with repository.SessionLocal.begin() as session:
        if not repository._farm_editor_exists(session, farm_id, email):
            return None
        row = session.execute(
            select(setups)
            .where(
                setups.c.id == simulation_id,
                setups.c.farm_id == farm_id,
            )
            .with_for_update()
        ).first()
        if row is None:
            return None
        if expected_revision is not None and row.revision != expected_revision:
            return None
        if row.creation_status == "done":
            return simulation_store._get_simulation(session, farm_id, simulation_id, email)
        if row.data.get("economics_recalculation"):
            raise CreationConflictError("Use the economics recalculation retry endpoint.")
        if expected_revision is None and row.creation_status != "failed":
            raise CreationConflictError("Kun mislykkede oprettelser kan prøves igen.")
        require_idle(session, simulation_id)
        revision = row.revision + 1
        session.execute(
            update(setups)
            .where(setups.c.id == simulation_id)
            .values(
                data={**row.data, "fields_initialized": False},
                fields={},
                field_order=[],
                revision=revision,
                creation_status="done",
            )
        )
        read_model_store.publish_simulation(
            session,
            simulation_id,
            revision,
            {
                "fields": [],
                "field_years": {},
                "yearly_summary": [],
                "crop_area_ranges": [],
                "saved_result": None,
                "comparison_availability": {"kind": "uncalculated"},
            },
            {"version": 3, "contributions": {}},
        )
        return simulation_store._get_simulation(session, farm_id, simulation_id, email)
