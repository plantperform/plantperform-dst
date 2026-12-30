"""Execute revision-bound optimization jobs locally or in Fargate."""

import logging
import time
from contextlib import contextmanager
from datetime import UTC, datetime

from sqlalchemy.exc import SQLAlchemyError

from app.data import optimization_store
from app.domain.optimization import (
    EXECUTION_TIMEOUT_SECONDS,
    MAX_JOB_ATTEMPTS,
    RETRY_DELAY_SECONDS,
    DeliveryOutcome,
    ExecutionResult,
    OptimizationInfeasibleError,
    OptimizeSimulationRequest,
    OptimizeSimulationResponse,
    YearlyOptimizeSimulationRequest,
)
from app.domain.soil import MissingSoilDataError
from app.services.optimization.failures import is_transient
from app.services.rotations.custom import simulation_scope
from optimizer.deadline import (
    SOLVER_TIME_LIMIT_SECONDS,
    OptimizationDeadlineError,
    check_deadline,
    remaining_time,
)
from optimizer.memory import memory_observation
from optimizer.orchestrator import (
    QuotaShortfallError,
    UntradableQuotaError,
    run_optimization,
    run_yearly_optimization,
)
from optimizer.preparation import hydrate, prepare
from optimizer.search import OptimizationUnknownError
from optimizer.stop import OptimizationStopped, watch_for_stop

logger = logging.getLogger(__name__)


def _result_error(code: str, error: Exception) -> dict[str, object]:
    failure: dict[str, object] = {"code": code, "message": str(error)}
    if isinstance(error, (QuotaShortfallError, UntradableQuotaError)):
        failure["detail"] = error.detail
    return failure


@contextmanager
def _timed_phase(phase, simulation_id, run_id, *, field_count=None, candidate_count=None):
    started = time.monotonic()
    try:
        yield
    finally:
        logger.info(
            "optimizer_phase simulation_id=%s run_id=%s phase=%s duration_seconds=%.3f "
            "field_count=%s candidate_count=%s memory=%s",
            simulation_id,
            run_id,
            phase,
            time.monotonic() - started,
            field_count,
            candidate_count,
            memory_observation(),
        )


def yearly_caps(
    request: YearlyOptimizeSimulationRequest,
    calendar_years: tuple[int, ...],
) -> dict[int | None, tuple[float | None, ...]]:
    """Only apply saved caps inside the captured planning window."""
    return {
        cap.kystvand_id: tuple(cap.max_n_load_by_year.get(year) for year in calendar_years)
        for cap in request.max_n_load_by_kystvandopland
    }


class _LocalExecutionContext:
    def __init__(self, timeout_seconds=EXECUTION_TIMEOUT_SECONDS):
        self.deadline = time.monotonic() + timeout_seconds

    def get_remaining_time_in_millis(self):
        return max(0, int((self.deadline - time.monotonic()) * 1000))


def execute(
    simulation_id,
    run_id,
    context,
    *,
    sqs_delivery=False,
    farm_id=None,
    on_claim=None,
):
    started = time.monotonic()
    received_at = datetime.now(UTC)
    with _timed_phase("claim", simulation_id, run_id):
        claimed = optimization_store.claim(
            simulation_id, run_id, sqs_delivery=sqs_delivery, farm_id=farm_id
        )
    if claimed is None:
        logger.info("optimizer_skipped simulation_id=%s run_id=%s", simulation_id, run_id)
        return ExecutionResult(DeliveryOutcome.ACK)
    row, farm_id, token = claimed

    def report_progress(progress):
        try:
            optimization_store.report_progress(
                simulation_id, run_id, token, row["input_revision"], progress
            )
        except SQLAlchemyError:
            # A missed progress update must not discard a feasible solution.
            logger.exception("optimizer_progress_write_failed run_id=%s", run_id)

    if on_claim is not None:
        on_claim(simulation_id, run_id, token, row["input_revision"])
    deadline_token = remaining_time.set(context.get_remaining_time_in_millis)
    outcome = "failed"
    saved = False
    result = ExecutionResult(DeliveryOutcome.ACK)
    queued_at = row.get("queued_at")
    logger.info(
        "optimizer_started simulation_id=%s run_id=%s attempt=%s dispatch_wait_seconds=%s",
        simulation_id,
        run_id,
        row["attempts"] + 1,
        round(max(0, (received_at - queued_at).total_seconds()), 3) if queued_at else None,
    )
    try:
        check_deadline()
        with _timed_phase("load_snapshot", simulation_id, run_id):
            snapshot = optimization_store.load_snapshot(
                simulation_id, run_id, token, row["input_revision"]
            )
        if snapshot is None:
            outcome = "stale"
            return ExecutionResult(DeliveryOutcome.ACK)
        with (
            simulation_scope(snapshot[0]),
            watch_for_stop(
                lambda: optimization_store.stop_requested(simulation_id, run_id, token)
            ) as interrupted,
        ):
            check_deadline()
            with _timed_phase("prepare_candidates", simulation_id, run_id):
                snapshot = prepare(*snapshot, yearly=row["kind"] == "yearly")
            request_type = (
                YearlyOptimizeSimulationRequest
                if row["kind"] == "yearly"
                else OptimizeSimulationRequest
            )
            request = request_type.model_validate(row["parameters"])
            calendar_years = snapshot[0].optimization_settings.calendar_years
            args = (farm_id, simulation_id, SOLVER_TIME_LIMIT_SECONDS)
            excluded = frozenset(request.excluded_afgrodekoder)
            hint = {
                choice["field_id"]: choice["rotation_id"]
                for choice in row.get("previous_assignments") or ()
            }
            with _timed_phase("solve", simulation_id, run_id):
                if row["kind"] == "yearly":
                    solved = run_yearly_optimization(
                        *args,
                        yearly_caps(request, calendar_years),
                        request.db2_swing_pct,
                        excluded,
                        row["requested_by"],
                        snapshot=snapshot,
                        quota_trades=tuple(request.quota_trades),
                        hint=hint,
                        on_progress=report_progress,
                    )
                else:
                    solved = run_optimization(
                        *args,
                        excluded,
                        row["requested_by"],
                        snapshot=snapshot,
                        hint=hint,
                        on_progress=report_progress,
                    )
            check_deadline()
            with _timed_phase(
                "hydrate_winners",
                simulation_id,
                run_id,
                field_count=len(snapshot[1]),
                candidate_count=len(solved.selected_candidates),
            ):
                selected = hydrate(snapshot, solved.selected_candidates)
            if selected is None:
                outcome = "stale"
                return ExecutionResult(DeliveryOutcome.ACK)
            check_deadline()
            response = OptimizeSimulationResponse(
                calendar_years=calendar_years,
                status="FEASIBLE" if interrupted.is_set() else solved.output.status,
                stopped_early=interrupted.is_set(),
                gap_limit_pct=solved.output.gap_limit_pct,
                optimality_gap_pct=solved.output.optimality_gap_pct,
                objective_db2=solved.output.total_db2,
                total_n_load_kg=solved.output.total_n_load_kg,
                total_leaching_kg=solved.output.total_leaching_kg,
                total_fen=solved.output.total_fen,
                fields=list(solved.fields),
                assignments=[
                    {"field_id": a.field_id, "rotation_id": a.rotation_id}
                    for a in solved.output.assignments
                ],
                total_db2_by_year={
                    calendar_years[i]: v
                    for i, v in enumerate(getattr(solved.output, "total_db2_by_year", ()))
                },
                total_n_load_by_year={
                    calendar_years[i]: v
                    for i, v in enumerate(getattr(solved.output, "total_n_load_by_year", ()))
                },
                quota_trades=list(getattr(solved, "quota_trades", ())),
                warnings=list(getattr(snapshot, "warnings", ())),
            )
            with _timed_phase(
                "persist_result", simulation_id, run_id, field_count=len(snapshot[1])
            ):
                saved = optimization_store.finish(
                    simulation_id,
                    run_id,
                    token,
                    row["input_revision"],
                    setup_fields=snapshot.setup_fields,
                    output={
                        "response": response.model_dump(mode="json"),
                        "economics_snapshot": snapshot[0].economics_snapshot.model_dump(
                            mode="json"
                        ),
                        "rotation_groups": {
                            key: value.model_dump(mode="json")
                            for key, value in (snapshot[0].rotation_groups or {}).items()
                        },
                        "fields_before": [
                            field.model_dump(mode="json")
                            for field in (snapshot.fields_before or snapshot[1])
                        ],
                        "selected_candidates": {
                            key: value.model_dump(mode="json") for key, value in selected.items()
                        },
                    },
                )
        outcome = "completed" if saved else "stale"
    except OptimizationStopped:
        saved = optimization_store.finish(simulation_id, run_id, token, row["input_revision"])
        outcome = "stopped" if saved else "stale"
    except (OptimizationInfeasibleError, OptimizationUnknownError) as error:
        saved = optimization_store.finish(
            simulation_id,
            run_id,
            token,
            row["input_revision"],
            error=_result_error(error.code, error),
        )
        outcome = saved or "stale"
    except Exception as error:
        logger.exception("optimizer_attempt_failed run_id=%s", run_id)
        retry = is_transient(error) and row["attempts"] + 1 < MAX_JOB_ATTEMPTS
        if isinstance(error, MemoryError):
            failure = {"code": "OUT_OF_MEMORY", "message": "Optimeringen løb tør for hukommelse."}
        elif isinstance(error, OptimizationDeadlineError):
            failure = {"code": "TIMEOUT", "message": str(error)}
        elif isinstance(error, (MissingSoilDataError, ValueError)):
            failure = _result_error("INVALID_INPUT", error)
        else:
            failure = {"code": "WORKER_ERROR", "message": "Optimeringen fejlede. Prøv igen."}
        saved = optimization_store.finish(
            simulation_id,
            run_id,
            token,
            row["input_revision"],
            retry=retry,
            error=failure,
        )
        outcome = ("retry" if retry else "failed") if saved else "stale"
        if saved == "stopped":
            outcome = "stopped"
        elif saved:
            result = ExecutionResult(
                DeliveryOutcome.RETRY if retry else DeliveryOutcome.DEAD_LETTER,
                retry_after=RETRY_DELAY_SECONDS if retry else None,
                error=failure,
            )
    finally:
        remaining_time.reset(deadline_token)
        logger.info(
            "optimizer_finished simulation_id=%s run_id=%s saved=%s outcome=%s "
            "duration_seconds=%.3f",
            simulation_id,
            run_id,
            saved,
            outcome,
            time.monotonic() - started,
        )
        if sqs_delivery and not saved:
            optimization_store.check_delivery_state(simulation_id, run_id)
    return result


def execute_local(simulation_id, run_id):
    for attempt in range(MAX_JOB_ATTEMPTS):
        try:
            result = execute(simulation_id, run_id, _LocalExecutionContext())
            if result.outcome != DeliveryOutcome.RETRY:
                return
        except Exception as error:
            logger.exception("local_optimizer_attempt_failed run_id=%s", run_id)
            if not is_transient(error) or attempt + 1 == MAX_JOB_ATTEMPTS:
                optimization_store.recover_run(simulation_id, run_id, interrupted=True)
                return
        if attempt + 1 < MAX_JOB_ATTEMPTS:
            time.sleep(RETRY_DELAY_SECONDS)
    optimization_store.recover_run(simulation_id, run_id, interrupted=True)
