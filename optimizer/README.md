# Optimizer

Production publishes identifier-only optimization messages to SQS. Each environment
runs up to ten Linux ARM64 ECS Fargate tasks, each with 4 vCPUs, 16 GiB memory and four
solver threads. Local development runs the same `optimizer` solver
package through backend background tasks. Production backend dependencies do
not include this package or OR-Tools.

New simulations default to four planning years to reduce optimization time.
Enable **Lang simulering (8 år)** in simulation settings to plan eight years.

## Lifecycle

The backend commits the queued run, sends its message, records `published_at`
using PostgreSQL's clock, then scales the service on submission. Each published,
unfinished run counts once, including runs already being solved. For 1–2 jobs
the service requests one task, for 3–5 it requests two, and for 6–8 it requests
three. Ten jobs request four tasks and 27 or more request ten. Each submission
sends the calculated total to ECS. If the next submission brings the unfinished
total to five, it requests two tasks. Wakeup
failures are logged and leave the accepted message in SQS. A later submission
for another simulation or a manual service startup must wake the worker to
drain the queue. Resubmitting an already-published run returns its status without
waking the worker; the current UI offers retry only for failed runs. The queue
accepts only `optimization` envelopes with `farmId`, `simulationId` and `runId`.

The task enables ECS task protection and receives one message using a 20-second
long poll. Every optimization job runs in a fresh spawned process with a two-hour
total deadline. The database lease lasts 121 minutes. SQS visibility and ECS task
protection each last 125 minutes.
Successful results remain guarded by run ID, input revision, lease token and
lease expiry. After confirming a child has stopped, the parent can fail its
matching claim even if that lease expired; it cannot overwrite a replacement
run or lease. OOM counters distinguish memory kills from unexplained exits.
Both clear the active lease and expose a failed result immediately.

Only identified transient infrastructure errors retry, with at most three
execution attempts. A proven infeasible optimization is saved as `infeasible`
with a Danish reason and acknowledged after the transaction commits. A duplicate
delivery is acknowledged even if an older worker saved it as `failed` with code
`INFEASIBLE`. The frontend shows the reason alongside the last successful figures.
If search ends at its time limit before finding a plan, the run is also saved
as `infeasible`, with reason `NO_SOLUTION_WITHIN_TIME_LIMIT`. The message describes
the search deadline, and both the first delivery and redeliveries are acknowledged.
Memory exhaustion, process crashes, application errors,
invalid messages/input, execution deadline failures and exhausted attempts go directly
to the DLQ. The submission’s `optimization_run` row stores the failed status and
error. The consumer
sends the original body and message attributes directly to the DLQ, then deletes
the source delivery only after a confirmed send. Send or deletion failures retain
the source request for retry. A redelivered failed run retries only the transfer,
without recomputing or incrementing execution attempts. Completed, replaced,
deleted or outdated requests are acknowledged and discarded. Replacing a failed
run before transfer finishes can therefore discard its old request without a
DLQ copy. Standard SQS may produce duplicate DLQ copies after an ambiguous send
or deletion failure; correlate them by run ID and `PlantPerformSourceMessageId`
(when the original message has room within SQS's ten-attribute limit), or by the
source message ID in worker logs.

After each job the task makes another 20-second poll. On an empty poll it requests
desired count zero, releases protection and exits. If a run was published since
the poll started, it polls again. A per-service PostgreSQL advisory lock orders
these decisions and is released during the SQS wait. Siblings remain protected through
execution and acknowledgement. A task waiting for its own deferred retry or
dead-letter handoff keeps polling under protection at desired count zero.
If every task is lost at zero, the next submission or a manual service start
wakes the queue. Queue-age, DLQ and worker-error alarms provide monitoring.

SIGTERM stops consumption and terminates any unfinished child without deleting
its message. Task protection guards normal scale-in and deployments, but cannot
prevent infrastructure failures or a forced task stop. Rolling deployments
allow up to 100% of the service's desired count and wait for protected tasks to drain.

## API and computation

Simulation creation saves settings and an economics snapshot synchronously with
HTTP 201. It does not generate candidates. Both optimization endpoints return
HTTP 202, taking `expectedRevision` and UUID `runId`; saved optimization options
remain authoritative. Run duration is controlled by the worker: preparation,
solving and publication share the two-hour execution deadline. After model
construction, CP-SAT searches for up to one hour, shortened if necessary to
reserve 30 seconds for publication. It can finish earlier at the 0.3% gap
target. A feasible plan at the time limit is published as a completed result.
Successful responses include `optimalityGapPct` when a finite bound is available,
measured against the solver objective including yearly quota payments. Earlier
results can omit this field. Legacy client-supplied or saved durations
are ignored; neither optimization endpoint accepts a duration setting.

On simulation creation or settings PATCH, `optimizationSettings.fieldCropRules`
maps field IDs to rules, for example `{"field-a": {"mode": "whitelist",
"afgrodeKoder": [1, 11]}, "field-b": {"mode": "blacklist", "afgrodeKoder": [5]}}`.
A whitelist must cover every main crop in the rotation; a single blacklisted
main crop rules out the whole rotation. Omitted fields have no field-specific
restriction. Supplying the map replaces it; `{}` clears all rules. Use farm
field IDs before the first run and simulation field IDs after capture. Both
optimizers apply the rules alongside the simulation-wide crop exclusions.

With a distinct-rotation cap that leaves rotations to choose between, both
optimizers share the original time budget across up to three search stages:

| Stage | Available multi-crop rotations | Gap target |
|---|---|---|
| 1 | All eligible rotations | 0.3% |
| 2 | The best plan's rotations plus up to five alternatives | 0.2% |
| 3 | The latest best plan's rotations plus up to two alternatives from stage 2 | 0.1% |

Each of the first two stages narrows after four minutes with the same set of
counted rotations in the best feasible plan. A change to that set restarts the
clock; improved DB2 alone does not. Any stage can finish at its own target.
The best verified plan carries forward. To choose alternatives, both optimizers
compare each actual field option with the plan's choice on that field. Higher
crop DB2 and lower N load always count, with equal weight. If a feed minimum is
set, higher feed output gets an equal third of the score. A feed maximum alone
has no effect on ranking. In yearly mode the comparison uses DB2 summed across
years and the largest annual improvement for N and feed.

Each measure is scaled by the sum of the best positive gain available on each
field in the current pool. Gains from different variants on the same field
cannot be combined: each rotation gets its best single option's combined
score there. Each pick adds the most score across fields beyond what the kept
rotations (including exempt options) and earlier picks already offer. Ties
favor the higher standalone score, then rotation ID. These scores choose the
shortlist only; the solver still maximizes net DB2 under all farm constraints,
including the rotation cap, single-crop exemptions, and locked fields.

Live progress is written for the first feasible plan, each improvement in net
DB2, and the first known gap. At unchanged DB2, tighter bounds trigger a write
only when the gap rounded **up to two decimals** decreases (e.g. 0.24% to
0.23%). Each write stores the unrounded gap. Across stage switches the frontend
keeps the last report until one of these updates. When the run ends the worker
saves the **final active stage's** actual gap, even if it never triggered a live update.
Normal completion at the stage target shows “Optimal løsning”. A manual stop
always shows the gap, or reports it as unknown if that stage had no bound yet.
Quota-value curves use their usual full search.
For an A/B test on the same simulation inputs, set `OPTIMIZER_ROTATION_TRIALS=0`
in the worker environment for the original search (default: enabled).
`rotation_trials_started` logs the stage and its allowed rotation groups at each switch.

The first execution captures farm fields and registry/soil context. Subsequent
runs retain field IDs, constraints, manual choices and captured context.
Alternative candidates exist only in worker memory. Only winning reports,
field/year outputs, provenance and compact display projections are published,
in one transaction. Failed or stale work preserves previous successful output.

Economics recalculation and history/view preparation run in the backend during
the HTTP request, with a cooperative 45-second budget and one attempt. Successful
calculation/retry actions return 200 and field registration returns 201 with
refreshed values. Failures are persisted; the existing explicit retry routes
remain available. Busy calculations return 409 and calculation timeouts return
504. Economics recalculation preserves crop choices, leaching and nitrogen
loads; it changes valuation overlays without running a solver. Backend startup
recovers interrupted small calculations and preserves production Fargate runs.

## Configuration and validation

Backend production configuration needs `APP_ENV=production`, `AWS_DEFAULT_REGION`,
`OPTIMIZER_QUEUE_URL`, `FARGATE_CLUSTER_NAME` and `FARGATE_SERVICE_NAME`.
The backend launch template supplies ECS names through a systemd drop-in.
Fargate receives these names, `OPTIMIZER_DLQ_URL`, `APP_CONFIG_BUCKET` and
`APP_CONFIG_KEY` from its task definition. Its role can send only to that DLQ. The worker loads `DATABASE_URL` from the S3 dotenv object unless
it is already set. Secrets are never baked into the image.

From `backend`, run `pixi run test`, `pixi run test-optimizer`, `pixi run lint`, and
`pixi run lint-optimizer`. Set `OPTIMIZER_TEST_DATABASE_URL` to a disposable UTF-8
PostGIS database to enable integration cases; they create and remove isolated
schemas. Never point tests at production data. The `production` Pixi environment
omits local solver dependencies: `pixi install --locked -e production`.

From the repository root, build with:

```bash
docker buildx build --platform linux/arm64 --load --provenance=false \
  -f optimizer/Dockerfile -t optimizer:test .
```

The image runs `python -m optimizer`. Running it locally requires an ARM64 host
or ARM64 emulation. Deployment CI builds on a native ARM64 runner.
Inspect phase logs for `load_snapshot`, `prepare_candidates`, `solve`,
`hydrate_winners` and `persist_result`. Within `solve`, `optimizer_model_built`
times CP-SAT model construction after rotation options are ready. `optimizer_search`
reports search duration and seconds from search start to its first feasible plan
(`none` if no plan was found). A yearly feed hint can produce a verified plan
earlier; its timing is logged separately as `yearly_feed_start`.

In dev first, pause submissions and drain the old workers to zero.
Deploy the backend and worker from the same revision
before resuming submissions. Ten tasks require 40 available Fargate On-Demand
vCPUs. Submit ten concurrent runs and verify a target of four. Check that an
idle task can request zero while protected siblings finish and publish results.
Exercise delayed retries and dead-letter handoffs at zero before repeating in live.

## Manual recovery of the confirmed development OOM

After deploying the configuration and worker, confirm the old task has
stopped and that no replacement is processing this run. With `DATABASE_URL`
pointing through the development database tunnel, run from `backend`:

```bash
PYTHONPATH=src pixi run python database/scripts/recover_optimization_oom.py \
  --simulation-id c3f79beb-505e-4bbc-97ab-4e1ccc166f0a \
  --run-id 6f8155f6-b722-4aaf-986d-37cb1db450ce
```

This is a dry run. Repeat with `--execute --confirm-worker-stopped`,
`--expected-revision` and `--expected-lease-token` from that output. The command
marks only that matching active claim failed, preserving previous results. It
refuses replaced runs, changed inputs, stale tokens or completed runs, and makes
no AWS calls. Then manually start the updated service to transfer the original
queued message (`9d8b0c45-6619-47f6-aee5-292fe1b60472`) to the DLQ when it becomes
visible, without optimization. This requires the original request to remain in
SQS. Verify failed status in the frontend and the correlated DLQ message before
starting a new run; replacing or deleting this run earlier discards its old
request on redelivery.
