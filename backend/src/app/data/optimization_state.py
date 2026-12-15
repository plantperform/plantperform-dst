"""Read the latest submission and the single saved plan independently."""

from sqlalchemy import and_, case, false, func, select

from app.data.db import optimization_run_table as runs
from app.data.db import simulation_result_table as plans
from app.data.db import simulation_table as setups

producer = runs.alias("producer")
plan_source = plans.join(producer)


def state_columns(*, details=False, output=False):
    source = setups.outerjoin(
        runs, and_(runs.c.simulation_id == setups.c.id, runs.c.is_latest)
    ).outerjoin(plan_source, plans.c.simulation_id == setups.c.id)
    status = case(
        (runs.c.input_revision != setups.c.revision, "outdated"),
        (and_(runs.c.status == "completed", plans.c.outdated), "outdated"),
        (runs.c.status.is_not(None), runs.c.status),
        (setups.c.revision > 0, "outdated"),
        else_="not_started",
    )
    columns = [
        setups.c.id.label("simulation_id"),
        status.label("status"),
        runs.c.run_id,
        runs.c.kind,
        runs.c.input_revision,
        runs.c.queued_at,
        runs.c.started_at,
        runs.c.finished_at,
        runs.c.error,
        func.coalesce(runs.c.stop_requested, false()).label("stop_requested"),
        plans.c.run_id.label("saved_run_id"),
        producer.c.kind.label("saved_kind"),
        plans.c.result_revision,
        func.coalesce(
            plans.c.outdated | (plans.c.result_revision != setups.c.revision), false()
        ).label("result_outdated"),
    ]
    if details:
        columns.extend([runs.c.parameters, runs.c.progress])
    if output:
        columns.append(plans.c.output)
    return select(*columns).select_from(source)


summary = state_columns().subquery("optimization_summary")
