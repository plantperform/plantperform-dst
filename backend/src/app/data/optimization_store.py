"""Execution leases and recovery. Always lock setup before result."""

import logging
from copy import deepcopy
from datetime import UTC, datetime, timedelta
from uuid import uuid4

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert

from app.data import read_model_store, repository, saedskifte_store
from app.data.db import SessionLocal, field_table
from app.data.db import optimization_run_table as runs
from app.data.db import simulation_result_table as plans
from app.data.db import simulation_table as setups
from app.data.simulation_store import _fields, split_field
from app.domain.field import FieldRecord
from app.domain.optimization import (
    LEASE_DURATION_SECONDS,
    MAX_JOB_ATTEMPTS,
    RETRY_DELAY_SECONDS,
    DeliveryOutcome,
    ExecutionResult,
    OptimizationAttemptsExhaustedError,
    OptimizationLeaseActiveError,
    OptimizationProgress,
    OptimizationTerminalError,
    effective_result_status,
)
from app.domain.simulation import Simulation

logger = logging.getLogger(__name__)


def fail_queued_run(simulation_id, run_id):
    """Initialization failure cannot overwrite a replacement or already claimed run."""
    with SessionLocal.begin() as session:
        if (
            session.execute(
                select(setups.c.id).where(setups.c.id == simulation_id).with_for_update()
            ).first()
            is None
        ):
            return
        session.execute(
            update(runs)
            .where(
                runs.c.simulation_id == simulation_id,
                runs.c.run_id == run_id,
                runs.c.status == "queued",
            )
            .values(
                status="failed",
                finished_at=datetime.now(UTC),
                error={
                    "code": "WORKER_ERROR",
                    "message": "Optimeringen kunne ikke starte. Prøv igen.",
                },
            )
        )


def _stored_status(row):
    return effective_result_status(row.status, (row.error or {}).get("code"))


def _raise_if_exhausted(row):
    if (
        row.status == "failed"
        and row.attempts >= MAX_JOB_ATTEMPTS
        and (row.error or {}).get("code") == "WORKER_ERROR"
    ):
        raise OptimizationAttemptsExhaustedError(row.error)
    if _stored_status(row) == "failed":
        raise OptimizationTerminalError(
            row.error or {"code": "WORKER_ERROR", "message": "Optimeringen fejlede."}
        )


def check_delivery_state(simulation_id, run_id):
    """Only acknowledge a rejected write when this delivery no longer needs execution."""
    with SessionLocal() as session:
        row = session.execute(
            select(
                runs.c.status,
                runs.c.attempts,
                runs.c.error,
                runs.c.lease_expires_at,
            )
            .join(setups, setups.c.id == runs.c.simulation_id)
            .where(
                runs.c.simulation_id == simulation_id,
                runs.c.run_id == run_id,
                runs.c.input_revision == setups.c.revision,
                runs.c.is_latest,
            )
        ).first()
    if row is None:
        return
    _raise_if_exhausted(row)
    if row.status == "in_progress" and row.lease_expires_at is not None:
        raise OptimizationLeaseActiveError(row.lease_expires_at)
    if row.status in ("queued", "in_progress"):
        raise RuntimeError("The optimization run still requires execution")


def delivery_result(simulation_id, run_id, farm_id):
    """Resolve redelivery without starting the optimizer or incrementing attempts."""
    with SessionLocal() as session:
        row = session.execute(
            select(
                setups.c.farm_id,
                setups.c.revision,
                runs.c.run_id,
                runs.c.input_revision,
                runs.c.status,
                runs.c.error,
                runs.c.lease_expires_at,
            )
            .join(runs, runs.c.simulation_id == setups.c.id)
            .where(setups.c.id == simulation_id, runs.c.is_latest)
        ).first()
    if row is None:
        return ExecutionResult(DeliveryOutcome.ACK)
    if row.farm_id != farm_id:
        return ExecutionResult(
            DeliveryOutcome.DEAD_LETTER,
            error={"code": "INVALID_INPUT", "message": "Optimization message farm does not match"},
        )
    if row.run_id != run_id or row.input_revision != row.revision:
        return ExecutionResult(DeliveryOutcome.ACK)
    if _stored_status(row) == "failed":
        return ExecutionResult(
            DeliveryOutcome.DEAD_LETTER,
            error=row.error or {"code": "WORKER_ERROR", "message": "Optimeringen fejlede."},
        )
    if row.status not in ("queued", "in_progress"):
        return ExecutionResult(DeliveryOutcome.ACK)
    if (
        row.status == "in_progress"
        and row.lease_expires_at is not None
        and row.lease_expires_at >= datetime.now(UTC)
    ):
        raise OptimizationLeaseActiveError(row.lease_expires_at)
    return None


def claim(simulation_id, run_id, *, sqs_delivery=False, farm_id=None):
    with SessionLocal.begin() as session:
        setup = session.execute(
            select(setups.c.id, setups.c.farm_id, setups.c.revision)
            .where(setups.c.id == simulation_id)
            .with_for_update()
        ).first()
        if setup is None:
            return None
        if farm_id is not None and setup.farm_id != farm_id:
            raise ValueError("Optimization message farm does not match the simulation")
        row = session.execute(
            select(
                runs,
                plans.c.output["response"]["assignments"].label("previous_assignments"),
            )
            .select_from(runs.outerjoin(plans, plans.c.simulation_id == runs.c.simulation_id))
            .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id, runs.c.is_latest)
            .with_for_update(of=runs)
        ).first()
        if row is None or row.input_revision != setup.revision:
            return None
        if sqs_delivery:
            _raise_if_exhausted(row)
        if row.status not in ("queued", "in_progress"):
            return None
        now = datetime.now(UTC)
        if row.status == "in_progress":
            if row.lease_expires_at is None:
                raise RuntimeError("The active optimization run has no execution lease")
            if row.lease_expires_at >= now:
                if sqs_delivery:
                    raise OptimizationLeaseActiveError(row.lease_expires_at)
                return None
        if row.stop_requested:
            # A stopped attempt whose lease expired must not start a fresh search.
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                .values(
                    status="stopped",
                    progress=None,
                    error=None,
                    finished_at=now,
                    lease_token=None,
                    lease_expires_at=None,
                )
            )
            return None
        if row.attempts >= MAX_JOB_ATTEMPTS:
            error = {
                "code": "WORKER_ERROR",
                "message": "Optimeringen nåede det maksimale antal forsøg. Prøv igen.",
            }
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                .values(
                    status="failed",
                    progress=None,
                    lease_token=None,
                    lease_expires_at=None,
                    finished_at=datetime.now(UTC),
                    error=error,
                )
            )
        else:
            token = str(uuid4())
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                .values(
                    status="in_progress",
                    progress=None,
                    started_at=now,
                    lease_token=token,
                    lease_expires_at=now + timedelta(seconds=LEASE_DURATION_SECONDS),
                    attempts=row.attempts + 1,
                )
            )
            return dict(row._mapping), setup.farm_id, token
    # Commit the terminal status before reporting an unsuccessful SQS delivery.
    if sqs_delivery:
        raise OptimizationAttemptsExhaustedError("The optimization attempt limit was reached")
    return None


def _execution_setup(session, simulation_id, run_id, token, revision, *, include_data=False):
    setup = session.execute(
        select(
            *(
                [setups.c.data, setups.c.revision, setups.c.creation_status]
                if include_data
                else [setups.c.revision]
            )
        )
        .where(setups.c.id == simulation_id)
        .with_for_update()
    ).first()
    if setup is None or setup.revision != revision:
        return None
    row = session.execute(
        select(
            runs.c.run_id,
            runs.c.status,
            runs.c.input_revision,
            runs.c.lease_token,
            runs.c.lease_expires_at,
        )
        .where(runs.c.simulation_id == simulation_id, runs.c.is_latest)
        .with_for_update()
    ).first()
    if (
        row is None
        or row.run_id != run_id
        or row.lease_token != token
        or row.input_revision != revision
        or row.status != "in_progress"
        or row.lease_expires_at is None
        or row.lease_expires_at < datetime.now(UTC)
    ):
        return None
    return setup


def stop_requested(simulation_id, run_id, token):
    """A replaced or deleted attempt can also stop working."""
    with SessionLocal() as session:
        requested = session.scalar(
            select(runs.c.stop_requested).where(
                runs.c.simulation_id == simulation_id,
                runs.c.run_id == run_id,
                runs.c.lease_token == token,
                runs.c.status == "in_progress",
            )
        )
        return requested is not False


def report_progress(simulation_id, run_id, token, revision, progress: OptimizationProgress):
    with SessionLocal.begin() as session:
        if _execution_setup(session, simulation_id, run_id, token, revision) is None:
            return
        best_db2 = runs.c.progress["net_db2_dkk_per_year"].as_float()
        db2 = progress.net_db2_dkk_per_year
        improved = best_db2.is_(None) | (best_db2 < db2)
        displayed_gap = progress.displayed_gap_pct
        if displayed_gap is not None:
            saved_gap = runs.c.progress["optimality_gap_pct"].as_float()
            # A raw gap above the new display ceiling was shown at least one hundredth higher.
            improved |= (best_db2 == db2) & (saved_gap.is_(None) | (saved_gap > displayed_gap))
        session.execute(
            update(runs)
            .where(
                runs.c.simulation_id == simulation_id,
                improved,
                runs.c.run_id == run_id,
            )
            .values(progress=progress.model_dump(mode="json"))
        )


def load_snapshot(simulation_id, run_id, token, revision):
    """Capture stable fields and small registry context, never read candidate caches."""
    with SessionLocal.begin() as session:
        setup = _execution_setup(session, simulation_id, run_id, token, revision, include_data=True)
        if setup is None:
            return None
        state = session.execute(
            select(setups.c.fields, setups.c.field_order, runs.c.parameters)
            .join(runs)
            .where(setups.c.id == simulation_id, runs.c.run_id == run_id)
        ).one()
        data = dict(setup.data)
        captured = state.parameters.get("simulation_settings", data)
        simulation = Simulation.model_validate(
            {**captured, "name": data["name"], "revision": revision}
        )
        setup_fields = deepcopy(state.fields)
        order = list(state.field_order)
        if not data.get("fields_initialized", True):
            read_model_store.require_farm_ready(session, simulation.farm_id)
            original = (
                session.execute(
                    select(field_table.c.data)
                    .where(field_table.c.farm_id == simulation.farm_id)
                    .order_by(field_table.c.created_at, field_table.c.id)
                )
                .scalars()
                .all()
            )
            fields = [
                FieldRecord.model_validate(value).model_copy(update={"id": str(uuid4())})
                for value in original
            ]
            rules = simulation.optimization_settings.field_crop_rules
            if rules:
                # Bind the farm-field selection to this snapshot, including retries and
                # quota-value calculations which reload the run's captured parameters.
                simulation.optimization_settings.field_crop_rules = {
                    field.id: rules[value["id"]]
                    for field, value in zip(fields, original, strict=True)
                    if value["id"] in rules
                }
                settings = simulation.optimization_settings.model_dump(mode="json")
                data["optimization_settings"] = settings
                parameters = {
                    **state.parameters,
                    "simulation_settings": {**captured, "optimization_settings": settings},
                }
                session.execute(
                    update(runs)
                    .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                    .values(parameters=parameters)
                )
            setup_fields = {
                field.id: split_field(field.model_dump(mode="json")) for field in fields
            }
            order = [field.id for field in fields]
            data["fields_initialized"] = True
        else:
            fields = _fields(session, simulation_id)
        missing = [field for field in fields if "calculation_context" not in setup_fields[field.id]]
        registry = repository._registry_contexts_for_imk_ids(
            session, list({field.imk_id for field in missing if field.imk_id is not None})
        )
        for field in missing:
            context = registry.get(field.imk_id)
            setup_fields[field.id]["calculation_context"] = (
                dict(context._mapping) if context else None
            )
        session.execute(
            update(setups)
            .where(setups.c.id == simulation_id)
            .values(fields=setup_fields, field_order=order, data=data)
        )
        if not simulation.fields_initialized:
            # Failures on the first attempt still leave the fields available for correction.
            read_model_store.publish_simulation(
                session,
                simulation_id,
                revision,
                {
                    "fields": [f.model_dump(mode="json") for f in fields],
                    "field_years": {},
                    "yearly_summary": [],
                    "crop_area_ranges": [],
                    "saved_result": None,
                    "comparison_availability": {"kind": "uncalculated"},
                },
                {"version": 3, "contributions": {}},
            )
        contexts = {field.id: setup_fields[field.id].get("calculation_context") for field in fields}
        return simulation, _with_registry_fradragsareal(session, fields), setup_fields, contexts


def _with_registry_fradragsareal(session, fields):
    """Give marker captured before the fradragsareal was kept the registry's.

    Only the returned marker carry it. The stored setup keeps the figures of the
    last run, on the area they were calculated on, until this run succeeds and
    writes every figure again.
    """
    uncaptured = [
        field for field in fields if field.imk_id is not None and field.fradragsareal_ha is None
    ]
    if not uncaptured:
        return fields
    registry = repository._registry_contexts_for_imk_ids(
        session, list({field.imk_id for field in uncaptured})
    )

    def fradragsareal(field):
        row = registry.get(field.imk_id)
        return (row.fradragsareal_ha if row is not None else None) or 0

    captured = {
        field.id: field.model_copy(update={"fradragsareal_ha": fradragsareal(field)})
        for field in uncaptured
    }
    return [captured.get(field.id, field) for field in fields]


def finish(
    simulation_id,
    run_id,
    token,
    revision,
    *,
    output=None,
    error=None,
    retry=False,
    setup_fields=None,
    stopped=False,
):
    if stopped and (not error or retry or output is not None):
        raise ValueError("Stopped-child recovery may only persist a terminal failure")
    with SessionLocal.begin() as session:
        # Rotation edits lock their definitions before invalidating affected plans.
        outdated = output is not None and saedskifte_store.snapshots_outdated(
            session, output.get("rotation_groups", {})
        )
        setup = session.execute(
            select(setups.c.revision).where(setups.c.id == simulation_id).with_for_update()
        ).first()
        if setup is None or setup.revision != revision:
            return False
        row = session.execute(
            select(runs)
            .where(runs.c.simulation_id == simulation_id, runs.c.is_latest)
            .with_for_update()
        ).first()
        if (
            row is None
            or row.run_id != run_id
            or row.lease_token != token
            or row.input_revision != revision
            or row.status != "in_progress"
            or row.lease_expires_at is None
            or (not stopped and row.lease_expires_at < datetime.now(UTC))
        ):
            return False
        status = "completed"
        if error:
            status = effective_result_status("failed", error.get("code"))
        if row.stop_requested and output is None and (not error or status == "infeasible" or retry):
            status, error, retry = "stopped", None, False
        values = dict(
            status="queued" if retry else status,
            progress=None,
            lease_token=None,
            lease_expires_at=None,
            finished_at=None if retry else datetime.now(UTC),
            error=error,
        )
        if output is not None:
            # Keep the output document readable by older export and copy consumers.
            output = {**output, "run_id": run_id, "result_revision": revision}
            plan = dict(run_id=run_id, result_revision=revision, output=output, outdated=outdated)
            session.execute(
                insert(plans)
                .values(simulation_id=simulation_id, **plan)
                .on_conflict_do_update(index_elements=[plans.c.simulation_id], set_=plan)
            )
        session.execute(
            update(runs)
            .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
            .values(**values)
        )
        if output is not None:
            if setup_fields is not None:
                session.execute(
                    update(setups).where(setups.c.id == simulation_id).values(fields=setup_fields)
                )
            read_model_store.publish_optimization(session, simulation_id, revision, run_id, output)
        return values["status"]


def fail_unclaimed(simulation_id, run_id, farm_id, error):
    """Fail startup errors without taking an active claim away from another worker."""
    with SessionLocal.begin() as session:
        setup = session.execute(
            select(setups.c.farm_id, setups.c.revision)
            .where(setups.c.id == simulation_id)
            .with_for_update()
        ).first()
        if setup is not None and setup.farm_id == farm_id:
            row = session.execute(
                select(runs)
                .where(
                    runs.c.simulation_id == simulation_id, runs.c.run_id == run_id, runs.c.is_latest
                )
                .with_for_update()
            ).first()
            if row is not None and row.input_revision == setup.revision:
                if row.status == "in_progress" and (
                    row.lease_expires_at is None or row.lease_expires_at >= datetime.now(UTC)
                ):
                    if row.lease_expires_at is None:
                        raise RuntimeError("The active optimization run has no execution lease")
                    raise OptimizationLeaseActiveError(row.lease_expires_at)
                if row.status in ("queued", "in_progress"):
                    session.execute(
                        update(runs)
                        .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                        .values(
                            status="failed",
                            progress=None,
                            error=error,
                            finished_at=datetime.now(UTC),
                            lease_token=None,
                            lease_expires_at=None,
                        )
                    )
                elif _stored_status(row) == "failed":
                    error = row.error or error
                else:
                    return None
                return error
    return None


def recover_local_optimization_runs():
    """Mark interrupted local optimization runs failed at backend startup."""
    with SessionLocal() as session:
        rows = session.execute(
            select(runs.c.simulation_id, runs.c.run_id).where(
                runs.c.status.in_(("queued", "in_progress"))
            )
        ).all()
    for row in rows:
        recover_run(row.simulation_id, row.run_id, interrupted=True)


def recover_run(simulation_id, run_id, *, dead_letter=False, interrupted=False):
    with SessionLocal.begin() as session:
        if (
            session.execute(
                select(setups.c.id).where(setups.c.id == simulation_id).with_for_update()
            ).first()
            is None
        ):
            return
        row = session.execute(
            select(runs)
            .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id, runs.c.is_latest)
            .with_for_update()
        ).first()
        now = datetime.now(UTC)
        if row is None or row.status not in ("queued", "in_progress"):
            return
        if row.status == "in_progress":
            expired = row.lease_expires_at is not None and row.lease_expires_at < now
        else:
            expired = (
                dead_letter
                or (
                    row.published_at is None
                    and row.queued_at < now - timedelta(seconds=RETRY_DELAY_SECONDS)
                )
                or row.queued_at < now - timedelta(days=4)
            )
        if interrupted or expired:
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                .values(
                    status="stopped" if row.stop_requested else "failed",
                    progress=None,
                    lease_token=None,
                    lease_expires_at=None,
                    finished_at=now,
                    error=None
                    if row.stop_requested
                    else {
                        "code": "WORKER_LOST",
                        "message": "Optimeringen kunne ikke fuldføres. Prøv igen.",
                    },
                )
            )
