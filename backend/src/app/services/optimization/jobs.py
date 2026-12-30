"""Submit optimization jobs without importing solver code in production."""

from __future__ import annotations

import json
import logging
import os
import time
from datetime import UTC, datetime

from fastapi import BackgroundTasks
from sqlalchemy import insert, select, update

from app.data import saedskifte_store
from app.data.db import SessionLocal
from app.data.db import optimization_run_table as runs
from app.data.simulation_store import _row, current_result, get_result
from app.domain.optimization import OptimizeSimulationRequest, YearlyOptimizeSimulationRequest
from app.domain.simulation import Simulation
from app.services.fargate_control import record_publication
from app.services.optimization.local import execute_local_when_ready
from app.services.optimization.queue import sqs_client
from app.services.rotations import custom

logger = logging.getLogger(__name__)


def is_production():
    return os.getenv("APP_ENV", "development").lower() == "production"


class SimulationNotFoundError(Exception):
    pass


class SubmissionConflictError(Exception):
    pass


class QueueUnavailableError(Exception):
    pass


def request_stop(farm_id, simulation_id, email, run_id):
    with SessionLocal.begin() as session:
        if _row(session, farm_id, simulation_id, email, lock=True, include_data=False) is None:
            raise SimulationNotFoundError
        row = session.execute(
            select(runs)
            .where(runs.c.simulation_id == simulation_id, runs.c.is_latest)
            .with_for_update()
        ).first()
        if row is None or row.run_id != run_id:
            raise SubmissionConflictError("Kørslen er erstattet af en anden optimering.")
        if row.status in ("queued", "in_progress") and not row.stop_requested:
            values = {"stop_requested": True}
            if row.status == "queued":
                values.update(status="stopped", finished_at=datetime.now(UTC), error=None)
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                .values(**values)
            )
        return current_result(session, simulation_id, include_output=False)


def submit(
    farm_id,
    simulation_id,
    email,
    kind,
    request,
    *,
    background_tasks: BackgroundTasks | None = None,
    transport: str | None = None,
):
    started = time.monotonic()
    production = transport == "sqs" if transport is not None else is_production()
    queue_url = os.getenv("OPTIMIZER_QUEUE_URL")
    if production and not queue_url:
        raise QueueUnavailableError("Optimeringskøen er ikke konfigureret.")
    if not production and background_tasks is None:
        raise QueueUnavailableError("Den lokale optimering er ikke konfigureret.")
    run_id = str(request.run_id)
    with SessionLocal.begin() as session:
        setup = _row(session, farm_id, simulation_id, email, lock=True)
        if setup is None:
            raise SimulationNotFoundError
        result = session.execute(
            select(runs)
            .where(runs.c.simulation_id == simulation_id, runs.c.is_latest)
            .with_for_update()
        ).first()
        if setup.revision != request.expected_revision:
            raise SubmissionConflictError("Scenariet er ændret. Genindlæs før en ny optimering.")
        simulation = Simulation.model_validate(setup.data)
        # Saved settings are authoritative. Legacy clients may still supply run options.
        if "optimization_settings" in setup.data:
            settings = simulation.optimization_settings
            if settings.kind != kind:
                raise SubmissionConflictError(
                    "Optimeringstypen er ændret. Genindlæs indstillingerne."
                )
            request_type = (
                YearlyOptimizeSimulationRequest if kind == "yearly" else OptimizeSimulationRequest
            )
            request = request_type.model_validate(
                {
                    **settings.model_dump(mode="json"),
                    "run_id": run_id,
                    "expected_revision": setup.revision,
                }
            )
        parameters = {
            **request.model_dump(mode="json"),
            "simulation_settings": simulation.model_dump(
                mode="json",
                exclude={"name", "result", "revision", "comparison_availability"},
            ),
        }
        if result is not None and result.run_id == run_id:
            if result.input_revision != setup.revision:
                raise SubmissionConflictError("Denne kørsel er forældet. Start en ny optimering.")
            # Validate through today's request model so obsolete client options
            # (including durations in queued legacy jobs) do not break retries.
            saved_request_type = (
                YearlyOptimizeSimulationRequest
                if result.kind == "yearly"
                else OptimizeSimulationRequest
            )
            saved_parameters = saved_request_type.model_validate(result.parameters).model_dump(
                mode="json"
            )
            if saved_parameters != request.model_dump(mode="json") or result.kind != kind:
                raise SubmissionConflictError(
                    "Kørsels-id er allerede brugt med andre indstillinger."
                )
            if result.published_at is not None or result.status != "queued":
                # Preserve the full response for an idempotent request; new
                # submissions do not load previous output before dispatch.
                return current_result(session, simulation_id)
        else:
            if result is not None and result.status in ("queued", "in_progress"):
                raise SubmissionConflictError("Scenariet har allerede en aktiv optimering.")
            if session.scalar(
                select(runs.c.run_id).where(
                    runs.c.simulation_id == simulation_id, runs.c.run_id == run_id
                )
            ):
                raise SubmissionConflictError("Denne kørsel er erstattet af en nyere optimering.")
            rotation_groups = saedskifte_store.resolve_selected(
                session, simulation.rotation_saedskiftevarianter
            )
            with (
                custom.rotation_scope(rotation_groups, simulation.godning.driftsform),
                custom.measure_scope(
                    simulation.tidlig_saaning,
                    simulation.mellemafgrode,
                    simulation.efterafgrode,
                ),
            ):
                custom.check_expansion(
                    simulation.rotation_saedskiftevarianter, simulation.rotation_n_norm_procenter
                )
            parameters["simulation_settings"]["rotation_groups"] = {
                key: value.model_dump(mode="json") for key, value in rotation_groups.items()
            }
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.is_latest)
                .values(is_latest=False)
            )
            session.execute(
                insert(runs).values(
                    simulation_id=simulation_id,
                    status="queued",
                    run_id=run_id,
                    kind=kind,
                    requested_by=email,
                    parameters=parameters,
                    input_revision=setup.revision,
                    queued_at=datetime.now(UTC),
                ),
            )
        if not production:
            # Reserve dispatch under the same lock so repeated local submissions
            # cannot register another background task before the first response.
            session.execute(
                update(runs)
                .where(runs.c.simulation_id == simulation_id, runs.c.run_id == run_id)
                .values(published_at=datetime.now(UTC))
            )
    try:
        if production:
            publishing = time.monotonic()
            sent = sqs_client().send_message(
                QueueUrl=queue_url,
                DelaySeconds=0,
                MessageBody=json.dumps(
                    {
                        "jobType": "optimization",
                        "farmId": farm_id,
                        "simulationId": simulation_id,
                        "runId": run_id,
                    }
                ),
            )
            logger.info(
                "optimizer_published simulation_id=%s run_id=%s message_id=%s "
                "publication_seconds=%.3f dispatch_seconds=%.3f",
                simulation_id,
                run_id,
                sent.get("MessageId"),
                time.monotonic() - publishing,
                time.monotonic() - started,
            )
            record_publication(simulation_id, run_id)
        else:
            background_tasks.add_task(execute_local_when_ready, simulation_id, run_id)
            logger.info(
                "optimizer_dispatched simulation_id=%s run_id=%s transport=local "
                "dispatch_seconds=%.3f",
                simulation_id,
                run_id,
                time.monotonic() - started,
            )
    except Exception as error:
        message = (
            "Kunne ikke sende optimeringen til køen. Prøv igen."
            if production
            else "Kunne ikke starte den lokale optimering. Prøv igen."
        )
        # An ambiguous SendMessage error must not fail a worker that already claimed the run.
        with SessionLocal.begin() as session:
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
                        "code": "QUEUE_UNAVAILABLE" if production else "WORKER_ERROR",
                        "message": message,
                    },
                )
            )
            if session.scalar(
                select(runs.c.status).where(
                    runs.c.simulation_id == simulation_id, runs.c.run_id == run_id, runs.c.is_latest
                ).with_for_update()
            ) in ("in_progress", "completed"):
                return current_result(session, simulation_id)
        raise QueueUnavailableError(message) from error
    current = get_result(farm_id, simulation_id, email)
    if current is None:
        raise SimulationNotFoundError
    if current.run_id != run_id:
        raise SubmissionConflictError("Kørslen er erstattet af en anden optimering.")
    return current
