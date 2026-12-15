"""Track stoppable optimization runs separately from the one saved plan per simulation."""

from alembic import op

revision = "20261211_0002"
down_revision = "20261211_0001"
branch_labels = None
depends_on = None

RUN_COLUMNS = (
    "kind",
    "parameters",
    "requested_by",
    "input_revision",
    "queued_at",
    "published_at",
    "started_at",
    "finished_at",
    "lease_token",
    "lease_expires_at",
    "attempts",
    "error",
    "progress",
)


def upgrade():
    op.execute("""
        CREATE TABLE optimization_run (
            simulation_id text NOT NULL REFERENCES simulation(id) ON DELETE CASCADE,
            run_id text NOT NULL, is_latest boolean NOT NULL DEFAULT true, kind text,
            parameters jsonb NOT NULL DEFAULT '{}', requested_by text, input_revision integer,
            queued_at timestamptz, published_at timestamptz, started_at timestamptz,
            finished_at timestamptz, lease_token text, lease_expires_at timestamptz,
            attempts integer NOT NULL DEFAULT 0, error jsonb, progress jsonb,
            stop_requested boolean NOT NULL DEFAULT false, status text NOT NULL,
            PRIMARY KEY (simulation_id, run_id),
            CONSTRAINT ck_optimization_run_status CHECK (status IN
                ('queued','in_progress','completed','infeasible','failed','outdated','stopped'))
        )
    """)
    op.execute(
        "CREATE UNIQUE INDEX ix_optimization_run_latest "
        "ON optimization_run(simulation_id) WHERE is_latest"
    )
    op.execute(
        "CREATE INDEX ix_optimization_run_active ON optimization_run(status, lease_expires_at) "
        "WHERE status IN ('queued','in_progress')"
    )
    # Take the result table's DDL lock before reading either run state or saved output.
    op.execute("ALTER TABLE simulation_result ADD COLUMN outdated boolean NOT NULL DEFAULT false")
    columns = ", ".join(RUN_COLUMNS)
    op.execute(f"""
        INSERT INTO optimization_run (simulation_id, run_id, status, {columns})
        SELECT simulation_id, run_id, status, {columns} FROM simulation_result
        WHERE run_id IS NOT NULL AND status <> 'not_started'
    """)
    # Some old copies retained their successful output only in the read model.
    op.execute("""
        UPDATE simulation_result r
        SET output = COALESCE(NULLIF(r.output, 'null'), '{}') || (v.data->'saved_result')
        FROM simulation_read_model v WHERE v.simulation_id = r.simulation_id
          AND r.output->>'response' IS NULL AND v.data->'saved_result'->>'response' IS NOT NULL
    """)
    op.execute("DELETE FROM simulation_result WHERE output->>'response' IS NULL")
    op.execute("""
        UPDATE simulation_result SET
            outdated = status = 'outdated',
            run_id = COALESCE(output->>'run_id',
                CASE WHEN status = 'completed' THEN COALESCE(run_id, parameters->>'run_id') END,
                (SELECT v.data->'saved_result'->>'run_id' FROM simulation_read_model v
                 WHERE v.simulation_id = simulation_result.simulation_id),
                'legacy:' || simulation_id),
            result_revision = COALESCE((output->>'result_revision')::integer, result_revision, 0)
    """)
    # A plan predating run IDs may have its own settings. If a later submission
    # overwrote them, keep the plan without attributing that submission's settings to it.
    op.execute("""
        WITH missing_producers AS (
            SELECT r.*, latest.run_id IS NULL AS is_latest,
                latest.run_id IS NULL AND r.status IN ('completed','outdated')
                    AND COALESCE(r.parameters->>'run_id', r.run_id) = r.run_id AS has_settings
            FROM simulation_result r
            LEFT JOIN optimization_run latest ON latest.simulation_id = r.simulation_id
            WHERE latest.run_id IS DISTINCT FROM r.run_id
        )
        INSERT INTO optimization_run
            (simulation_id, run_id, is_latest, status, kind, input_revision, parameters)
        SELECT simulation_id, run_id, is_latest,
            CASE WHEN outdated THEN 'outdated' ELSE 'completed' END,
            CASE WHEN has_settings THEN kind END, result_revision,
            CASE WHEN has_settings THEN parameters ELSE '{}' END
        FROM missing_producers
    """)
    op.drop_index("ix_simulation_result_active", table_name="simulation_result")
    op.drop_constraint("ck_simulation_result_status", "simulation_result")
    for column in (*RUN_COLUMNS, "status"):
        op.drop_column("simulation_result", column)
    op.execute("""
        ALTER TABLE simulation_result ALTER COLUMN output SET NOT NULL,
            ALTER COLUMN run_id SET NOT NULL, ALTER COLUMN result_revision SET NOT NULL,
            ADD CONSTRAINT fk_simulation_result_producer FOREIGN KEY(simulation_id,run_id)
            REFERENCES optimization_run(simulation_id,run_id)
    """)


def downgrade():
    # The previous schema can represent only the latest submission and one plan.
    op.execute("LOCK TABLE optimization_run IN ACCESS EXCLUSIVE MODE")
    op.execute("ALTER TABLE simulation_result RENAME TO saved_plan")
    op.execute("""
        CREATE TABLE simulation_result (
            simulation_id text PRIMARY KEY REFERENCES simulation(id) ON DELETE CASCADE,
            run_id text, result_revision integer, output jsonb,
            status text NOT NULL DEFAULT 'not_started', kind text,
            requested_by text, parameters jsonb NOT NULL DEFAULT '{}', input_revision integer,
            queued_at timestamptz, published_at timestamptz, started_at timestamptz,
            finished_at timestamptz, lease_token text, lease_expires_at timestamptz,
            attempts integer NOT NULL DEFAULT 0, error jsonb, progress jsonb,
            CONSTRAINT ck_simulation_result_status CHECK (status IN ('not_started','queued',
                'in_progress','completed','infeasible','failed','outdated'))
        )
    """)
    columns = ", ".join(RUN_COLUMNS)
    op.execute(f"""
        INSERT INTO simulation_result (simulation_id, run_id, status, {columns})
        SELECT simulation_id, run_id,
            CASE WHEN status = 'stopped' OR input_revision <> s.revision THEN 'outdated'
                 ELSE status END, {columns}
        FROM optimization_run j JOIN simulation s ON s.id = j.simulation_id
        WHERE j.is_latest
    """)
    op.execute(
        "INSERT INTO simulation_result(simulation_id, status) "
        "SELECT id, CASE WHEN revision > 0 THEN 'outdated' ELSE 'not_started' END "
        "FROM simulation ON CONFLICT DO NOTHING"
    )
    op.execute("""
        UPDATE simulation_result r SET
            status=CASE WHEN r.status='completed' AND p.outdated THEN 'outdated' ELSE r.status END,
            output=p.output || jsonb_build_object(
            'run_id',p.run_id,'result_revision',p.result_revision),
            result_revision=p.result_revision
        FROM saved_plan p
        WHERE r.simulation_id=p.simulation_id
    """)
    op.execute("DROP TABLE saved_plan")
    op.execute("DROP TABLE optimization_run")
    op.execute(
        "CREATE INDEX ix_simulation_result_active ON simulation_result(status, lease_expires_at)"
    )
