# PlantPerform

PlantPerform is decision-support software for nitrogen-aware crop rotation
planning. This repository contains the application implementation:

- `frontend/`: React, Vite, and TypeScript web application.
- `backend/`: FastAPI service, shared domain models, calculations, and persistence.
- `optimizer/`: solvers and job execution for local runs and ARM64 ECS Fargate
  ([setup and checks](optimizer/README.md)).
- `backend/database/`: local PostGIS setup, migrations, and registry loader.

Deployment infrastructure and environment-specific configuration are
maintained separately.

## Run locally

### Prerequisites

- [Pixi](https://pixi.sh/)
- Node.js 22.23.4 or a later 22.x release (see `frontend/.nvmrc`) and npm
- Docker with Docker Compose

### Start the database and backend

Create the local backend environment file:

```bash
cp backend/.env.default backend/.env
```

Authentication requires two locally generated secrets in `backend/.env`:
`AUTH_JWT_SECRET` and `AUTH_REFRESH_PEPPER` should each be at least 32 random
characters. In local development, verification and password reset links are printed in
the backend console automatically. The AWS deployment supplies the production
email settings at runtime and sends through Amazon SES without SMTP
credentials. `PUBLIC_APP_URL` must point to the frontend that is being used and
is also used as the default CORS origin. Set `CORS_ORIGINS` only when the
frontend needs to allow additional origins.
The authentication secrets are intentionally placeholders in `.env.default`; real
secrets must never be committed.

Then install the environment, start PostGIS, and run the API:

```bash
cd backend
pixi install
pixi run db-up
pixi run dev
```

`db-up` waits for the database and applies any new migrations, so run it again
after pulling changes.

Pixi installs the backend and optimizer packages in editable mode.
Keep both directories together; changes to either package are available in the
same development environment. Production uses a separate `production` Pixi environment
without the solver package or OR-Tools. Economics and view calculations run
synchronously in the backend with a 45-second cooperative budget.

With `APP_ENV=development` (the default), optimization runs in the backend's
background thread pool without AWS credentials, SQS, or a separate worker.

Set `APP_ENV=production` to use SQS and the separate ARM64 Fargate worker; see
[optimizer setup](optimizer/README.md).

The API listens on `http://localhost:8000`; its health endpoint is
`http://localhost:8000/api/v0/healthz`.

While developing a migration, revert the latest revision before editing it:

```bash
pixi run db-revert
```

If a migration has been edited before it was reverted, reset the local
database instead. This removes the Docker volume, recreates PostGIS, waits for
it to become healthy, and applies all migrations from scratch:

```bash
pixi run db-reset
```

`db-reset` is destructive and removes all data in the local database volume.

### Start the frontend

In another terminal:

```bash
cd frontend
npm ci
npm run dev
```

Open the URL printed by Vite, normally `http://localhost:5173`. The development
server proxies `/api` requests to the backend on port 8000.

## Registry data

Registry source data is not distributed with this repository. If you are
authorized to use it, place the merged registry file at
`backend/database/data/raw/V1_1_IMK2026_n604144_gpkg_merged.gpkg` and the
provided `ANGJ-data/` directory beside it.

The registry uses the 2025 catchments for field assignment. The map and
the national name dictionary also require
`ANGJ-data/Overlay-kort/Kystvandoplande_VP3_II_2026.shp` and its `.shx`,
`.dbf`, `.prj` and `.cpg` files. To populate just the boundaries and names
on an existing migrated database, run `pixi run load-kystvandopland-graenser`
from `backend/`.

Apply migrations and load all registry, Kystvandopland, MARS, historical
fertilizer, crop-rotation, crop-norm, runoff, and economics lookup data with
one command:

```bash
cd backend
pixi run load-registry-data
```

The command truncates and repopulates `registry_field` and related source-data
tables. Do not run it against a database whose registry contents must be
preserved. See `backend/database/scripts/README.md` for source details and
individual troubleshooting commands.

## Development checks

Simulation and farm display data is prepared by workers and read through compact
view endpoints. See [the read-model rollout](docs/read-model-rollout.md) for the
coordinated migration, automatic preparation on first use, and checks in eusc-dev.
Existing snapshots survive code and reference-data changes; users can choose
"Genberegn historik" to refresh farm history.

```bash
cd backend && pixi run test && pixi run test-optimizer && pixi run lint && pixi run lint-optimizer
cd frontend && npm run lint && npm run build
```

Database migrations are managed with Alembic. New migrations must be applied
before running application code that depends on them. `db-up` does so locally; for
any other database, run:

```bash
cd backend
pixi run db-migrate
```

## Crop icons

The crop group icons in the frontend
(`frontend/src/components/farm/crop-icons.tsx`) are inlined SVG paths from
these sets. The paths are used as they are; the app only sets colour and size.

- [Game Icons](https://game-icons.net) by Delapouite (flax, potato, beet,
  high grass, grass, oak leaf, round straw bale) and Lorc (daisy), licensed
  [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/).
- [Emoji One (Monotone)](https://github.com/EmojiTwo/emojitwo) (sheaf of rice,
  ear of corn), licensed
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [Material Symbols](https://github.com/google/material-design-icons) by Google
  (wheat), licensed
  [Apache 2.0](https://github.com/google/material-design-icons/blob/master/LICENSE).
- [Fluent Emoji](https://github.com/microsoft/fluentui-emoji) by Microsoft
  (pea pod), licensed
  [MIT](https://github.com/microsoft/fluentui-emoji/blob/main/LICENSE).

The [economics backend API](backend/ECONOMICS_API.md) documents shared modules,
frozen simulation snapshots, and explicit manual recalculation.
