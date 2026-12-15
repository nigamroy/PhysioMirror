# @physiomirror/worker-api

PhysioMirror API ported to a **Cloudflare Worker** — TypeScript + [Hono](https://hono.dev)
on top of **D1** (Cloudflare's SQLite). This is a port of `services/api`
(FastAPI + SQLAlchemy + PostgreSQL) and implements the same `/api/v1`
contract — the 29 paths in `services/api/openapi.json` — field-for-field,
plus one extra convenience route (`POST /api/v1/admin/seed`).

> College research prototype — NOT production. Simplicity over hardening.

## What's different from the FastAPI version

- **Password hashing — PBKDF2 instead of argon2.** argon2 cannot run on
  Cloudflare Workers. Passwords are hashed with **PBKDF2-HMAC-SHA256**
  (WebCrypto, 100k iterations, 16-byte salt) and stored as
  `pbkdf2$<iterations>$<salt_b64>$<hash_b64>`. Argon2 hashes produced by the
  Python backend **cannot** be verified here — the seed hashes
  `Password123!` with PBKDF2 at seed time so seeded users can log in.
- **UUIDs / timestamps / JSON** are stored as `TEXT` (ISO-8601 / `YYYY-MM-DD`
  / JSON-serialized), booleans as `INTEGER 0/1`, enums as `TEXT` + `CHECK`.
- **JWT** is HS256 via [`jose`](https://github.com/panva/jose) (WebCrypto).
  Same claims and lifetimes as the Python impl (30 min access, 7 day
  rotating refresh persisted in `refresh_tokens`).
- **Error envelope** mirrors FastAPI: `{"detail": "..."}` for raised errors,
  `{"detail": [{loc, msg, type}]}` for 422 validation failures.
- **CORS is permissive** (`Access-Control-Allow-Origin: *`) — the dashboard
  runs on a different origin.

## Layout

```
src/
  index.ts        Hono app, CORS, error envelope, route mounting
  env.ts          Bindings (DB, JWT_SECRET, SEED_TOKEN) + tunables
  security.ts     PBKDF2 hashing + jose JWT helpers
  auth.ts         Bearer auth + care_links RBAC (port of deps.py)
  alerts.ts       Alert rules (port of services/alerts.py)
  seed.ts         Idempotent demo seed (port of scripts/seed.py)
  validate.ts     Request validation → FastAPI-style 422 envelope
  db.ts           Row types + response mappers
  routes/         One module per FastAPI router
migrations/
  0001_init.sql   D1 DDL for every SQLAlchemy table
test/             vitest + @cloudflare/vitest-pool-workers suite
```

## Setup

```bash
pnpm install
```

Secrets for local dev live in `.dev.vars` (already committed with dev-only
values):

```
JWT_SECRET=dev-only-jwt-secret-change-me
SEED_TOKEN=dev-seed-token
```

## Local development

```bash
# apply migrations to the local D1 (in .wrangler/state)
pnpm --filter @physiomirror/worker-api db:migrate:local

# boot the worker on http://localhost:8787
pnpm --filter @physiomirror/worker-api dev

# load demo data (idempotent)
curl -X POST http://localhost:8787/api/v1/admin/seed \
  -H 'X-Seed-Token: dev-seed-token'

# log in as a seeded user (password: Password123!)
curl -X POST http://localhost:8787/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"patient1@rehabcoach.dev","password":"Password123!"}'
```

Seeded users (all `Password123!`): `admin@`, `clinician@`, `patient1@`,
`patient2@`, `caregiver@` `@rehabcoach.dev` — same dataset as
`services/api/scripts/seed.py`.

## Tests

```bash
pnpm --filter @physiomirror/worker-api test        # vitest + workers pool, no CF account needed
pnpm --filter @physiomirror/worker-api typecheck   # tsc --noEmit
```

The suite runs the real worker against an in-memory D1 (migrations applied
in `beforeAll`) and mirrors the pytest critical paths: auth + refresh
rotation, the care_links RBAC matrix, plan/session scoping, pain → alert
rules, inactivity dedup, analytics, export/delete, and the seed endpoint.

## Deploy

```bash
# 1. Create the D1 database (one time) and paste the printed database_id
#    into wrangler.jsonc → d1_databases[0].database_id
wrangler d1 create rehabcoach-d1

# 2. Apply migrations to the remote database
pnpm --filter @physiomirror/worker-api db:migrate:remote

# 3. Set secrets
wrangler secret put JWT_SECRET          # any strong random string
wrangler secret put SEED_TOKEN          # optional — enables POST /admin/seed

# 4. Deploy
pnpm --filter @physiomirror/worker-api deploy

# 5. Seed the remote database (once, then optionally unset SEED_TOKEN)
curl -X POST https://<worker>.workers.dev/api/v1/admin/seed \
  -H "X-Seed-Token: <your-seed-token>"
```

If `SEED_TOKEN` is not set, `POST /api/v1/admin/seed` returns 404.

## Contract coverage

All 29 `/api/v1` paths from `openapi.json` are implemented plus `GET /health`
and `GET /api/v1/health`. Extra (non-contract) route:
`POST /api/v1/admin/seed` — guarded by `SEED_TOKEN`.

Known intentional deviations:

- PBKDF2 password hashes (see above) — a re-hash is required when migrating
  data from Postgres.
- Validation 422s return a single `detail` item rather than FastAPI's full
  list; the envelope shape is identical.
- Timestamps serialize as ISO-8601 with a `Z` suffix (e.g.
  `2026-09-17T18:36:24.459Z`), matching pydantic's UTC rendering.
