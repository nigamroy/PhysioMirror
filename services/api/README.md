# PhysioMirror API

Research prototype backend for the rehab-coaching monorepo — **Phase 2**:
the spec section 7 data model, JWT auth + RBAC, alert rules, consents,
export/delete, analytics, and a committed `openapi.json` for client
generation.

- Python 3.12, managed with [uv](https://docs.astral.sh/uv/)
- FastAPI + SQLAlchemy 2.x **async** + Alembic (Postgres via `psycopg` v3;
  tests run on SQLite via `aiosqlite` — no Postgres needed for `pytest`)
- Passwords hashed with argon2 (`pwdlib`); JWTs via `pyjwt`

## Local development

```bash
uv sync --all-extras          # create .venv and install deps (incl. dev group)
docker compose -f ../../docker-compose.yml up -d db
uv run alembic upgrade head
uv run python scripts/seed.py
uv run uvicorn app.main:app --reload
```

- API docs: http://localhost:8000/docs
- Healthchecks: `GET /health`, `GET /api/v1/health` → `{"status": "ok"}`
- Seeded users (password `Password123!`): `admin@`, `clinician@`,
  `patient1@`, `patient2@`, `caregiver@rehabcoach.dev`

Copy `.env.example` to `.env` to override defaults.

## Auth model

- `POST /api/v1/auth/register` — self-register `patient`/`caregiver`/`self_user`
  (clinician/admin are seeded or admin-provisioned; the schema rejects them).
- Access JWT: 30 min. Refresh JWT: 7 days, persisted in `refresh_tokens` and
  **rotated** on every `/auth/refresh` (old token revoked → replay fails);
  `/auth/logout` revokes the presented refresh token.
- `POST /auth/login` and `POST /auth/register` are rate-limited:
  `AUTH_RATE_LIMIT_ATTEMPTS` (10) per client IP per
  `AUTH_RATE_LIMIT_WINDOW_SECONDS` (300s) → `429` + `Retry-After`. The
  limiter is an **in-memory, per-process** sliding window — exact only for
  the single-process container; a multi-replica deployment would need a
  shared store. A non-positive attempt count disables it (tests/tools).
- RBAC: `care_links` is the authorization basis — clinicians/caregivers can
  only touch linked patients. Caregivers are **read-only**. Admins bypass
  link checks.

## Alert rules (evaluated server-side on write)

| Rule                | Trigger                                                                                         | Severity |
| ------------------- | ----------------------------------------------------------------------------------------------- | -------- |
| `pain_increase`     | `after - before ≥ 3` for one session                                                            | warning  |
| `high_pain`         | any pain score ≥ 8                                                                              | critical |
| `safety_violations` | ≥ `SAFETY_VIOLATION_THRESHOLD` (default 3) reps with violations in one session                  | warning  |
| `inactivity`        | no completed session for `INACTIVITY_ALERT_DAYS` (default 2); deduplicated while unacknowledged | info     |

Inactivity is evaluated by `scripts/check_inactivity.py` (nightly-able) and
`POST /api/v1/admin/check-inactivity` (admin).

## Session telemetry (Phase 5)

- `POST /api/v1/sessions` also accepts optional `faults` (form events:
  `exercise_id`, `fault_key`, `severity`, `joint_or_landmark?`,
  `rep_index?`, `occurred_at_ms`) and `rep_scores` (`rep_index`, `counted`,
  `quality_score`, `fault_codes`) — derived metrics only, persisted
  atomically and deduplicated with the session's `client_request_id`.
- `POST /api/v1/sessions/{id}/recording` — upload the fixture-format
  landmark recording (`RecordedSession` JSON). Patient-only; requires a
  granted `recording_upload` consent row, `exerciseId` must match the
  session's plan-item exercise, `sessionId` must equal the session's
  `client_request_id`, body ≤ 8 MB (413), one recording per session (409).
- `GET /api/v1/sessions/{id}/recording` — the patient, or any role with
  care-link access to that patient (same authz as reading the session).
- Plan `POST`/`PUT` writes append an audit row to `plan_change`.

## Session notes & nudges (Phase 9)

- `POST /api/v1/sessions/{id}/notes` — clinician annotation on a session
  (linked clinician or admin; `client_request_id` dedupe). Read via
  `GET /api/v1/sessions/{id}/notes` — linked clinician, admin, **and the
  patient themself** (research-prototype transparency; caregivers → 403).
  `DELETE /api/v1/notes/{id}` — author or admin.
- `POST /api/v1/patients/{id}/nudges` — clinician→patient in-app message
  (`kind`: `encouragement`/`check_in`/`form_tip`, body ≤ 500,
  `client_request_id` dedupe). `GET /api/v1/nudges` — the patient's own
  inbox (newest first, `limit`/`offset`/`unread_only`);
  `POST /api/v1/nudges/{id}/read` — idempotent read-marking. Caregivers
  can neither send nor read nudges.
- `pain_entries.location` — optional free-form body-location slug
  (≤ 64 chars, e.g. `"left_knee"`) on pain-entry create/read.
- Session notes and nudges are included in `GET /me/export`
  (`session_notes`/`nudges` for the patient subject,
  `session_notes_authored`/`nudges_authored` for the clinician author).

## Account data (DPDP-style)

- `GET /api/v1/me/export` — full JSON dump of the caller's own data.
- `DELETE /api/v1/me` — hard delete. Cascades: a patient's profile, care
  links, plans + items, sessions + rep results, pain entries, alerts,
  consents and refresh tokens are deleted. For clinicians/caregivers the
  user's links/profile/consents/tokens are deleted while
  `plans.clinician_id` / `alerts.acknowledged_by` are set to NULL so patient
  history survives.
- `POST /api/v1/consents`, `GET /api/v1/consents` — own consent records.

## AI endpoints (`/api/v1/ai/*`)

Ported from `services/worker-api` (the same SSE contract:
`meta` / `thinking` / `tool` / `token` / `done` / `error`). This service
calls **Workers AI over REST** — there is no binding here:

```
POST https://api.cloudflare.com/client/v4/accounts/{CF_ACCOUNT_ID}/ai/run/{model}
Authorization: Bearer {CF_AI_API_TOKEN}
```

- `POST /ai/chat` — patient coaching chat (SSE) with a llama-guard
  pre-check and patient-scoped tools (`get_todays_plan`,
  `get_recent_sessions`, `get_pain_history`, `get_progress_summary` — the
  patient id comes from the JWT, never from model args).
- `POST /ai/session-summary` — SSE; cached per session in `ai_summaries`.
- `GET /ai/insights` — JSON, cached 6h in `ai_cache` per locale.
- `POST /ai/motivation` — JSON, cached 1h.
- `POST /ai/clinician-brief` — SSE, clinician-only; cached 1h.

Model fallback chain: `@cf/zai-org/glm-5.3-flash` →
`@cf/moonshotai/kimi-k2.7-code` → `@cf/meta/llama-3.3-70b-instruct-fp8-fast`
(~20s timeout per call; `reasoning_effort` only to `@cf/zai-org/*`, tools
only to function-calling models). Reasoning streams on the `thinking`
channel — never into `token`s or stored output. Chain exhaustion → in-band
`error` event (streams) or `503 {"detail":{"code":"ai_unavailable"}}` (JSON
endpoints). Unset credentials → `ai_unavailable`, never a crash.

## Test / lint / typecheck

```bash
uv run pytest                 # SQLite in-memory; no Postgres needed
uv run ruff check .
uv run ruff format --check .
uv run mypy .                 # strict mode
```

## Docker

```bash
docker build -t physiomirror-api .
docker run -p 8000:8000 physiomirror-api   # entrypoint runs `alembic upgrade head` first
```

## Production deploy (Cloudflare Containers)

The image deploys as a Cloudflare Container fronted by a routing Worker
(`worker/index.ts` + `wrangler.jsonc`; decision D1). Migrations run at
container start. Secrets (`DATABASE_URL`, `JWT_SECRET_KEY`,
`CF_AI_API_TOKEN`) are set via `wrangler secret put` — see
[`../../docs/DEPLOY_FASTAPI.md`](../../docs/DEPLOY_FASTAPI.md) for the full
runbook, then:

```bash
pnpm install                     # repo root — installs worker deps
pnpm --filter @physiomirror/api deploy
```

## Migrations

`alembic/env.py` reads `DATABASE_URL` from app settings. The initial
revision covers all spec tables (UUID PKs, native PG enums persisting
lowercase values, JSONB with a SQLite JSON variant).

```bash
uv run alembic revision --autogenerate -m "..."
uv run alembic upgrade head
```

## Scripts

| Script                               | Purpose                                                                                      |
| ------------------------------------ | -------------------------------------------------------------------------------------------- |
| `scripts/seed.py`                    | Idempotent demo data (users, links, exercise templates, plans, sessions, pain entries)       |
| `scripts/seed_templates.py <json>`   | Upsert exercise templates from the engine catalog (sets `clinical_only` from `clinicalOnly`) |
| `scripts/seed_protocol_templates.py` | Upsert sample `protocol_template` rows (`clinician_reviewed=false` placeholders)             |
| `scripts/check_inactivity.py [days]` | Run the inactivity alert rule standalone                                                     |
| `scripts/export_openapi.py`          | Regenerate `openapi.json`                                                                    |

## Environment variables

| Variable                         | Default                                                                | Description                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `DATABASE_URL`                   | `postgresql+psycopg://rehabcoach:rehabcoach@localhost:5432/rehabcoach` | SQLAlchemy database URL                                                                                |
| `APP_ENV`                        | `development`                                                          | Environment name (dev/staging/prod)                                                                    |
| `JWT_SECRET_KEY`                 | `change-me-in-production`                                              | Secret used to sign JWTs                                                                               |
| `CORS_ORIGINS`                   | `http://localhost:3000,http://localhost:5173`                          | Comma-separated list of allowed origins                                                                |
| `ACCESS_TOKEN_EXPIRE_MINUTES`    | `30`                                                                   | Access-token lifetime                                                                                  |
| `REFRESH_TOKEN_EXPIRE_DAYS`      | `7`                                                                    | Refresh-token lifetime                                                                                 |
| `AUTH_RATE_LIMIT_ATTEMPTS`       | `10`                                                                   | Login/register attempts per IP per window (per-process; ≤0 disables)                                   |
| `AUTH_RATE_LIMIT_WINDOW_SECONDS` | `300`                                                                  | Sliding window for the auth attempt limit                                                              |
| `SAFETY_VIOLATION_THRESHOLD`     | `3`                                                                    | Reps-with-violations that trigger an alert                                                             |
| `INACTIVITY_ALERT_DAYS`          | `2`                                                                    | Days without a completed session before alert                                                          |
| `RECORDING_RETENTION_DAYS`       | `90`                                                                   | `session_recording` retention; expired rows read 404 and are purged via `POST /admin/purge-recordings` |
| `CF_ACCOUNT_ID`                  | —                                                                      | Cloudflare account id for Workers AI REST                                                              |
| `CF_AI_API_TOKEN`                | —                                                                      | Workers AI API token (secret — never commit)                                                           |

## Layout

```
app/
  main.py            # create_app() factory, middleware, /health
  config.py          # pydantic-settings Settings
  db.py              # async engine/session + get_db dependency
  models.py          # SQLAlchemy models (spec section 7)
  security.py        # argon2 hashing + JWT helpers
  deps.py            # auth + RBAC dependencies
  schemas.py         # Pydantic v2 request/response schemas
  services/alerts.py # server-side alert rules
  services/ai.py     # Workers AI REST client + model fallback chain
  services/ai_tools.py # patient-scoped chat tools
  services/rate_limit.py # in-memory auth-attempt sliding-window limiter
  api/router.py      # root APIRouter mounted at /api/v1
  api/routes/        # auth, patients, care-links, templates, plans,
                     # sessions, session-notes, nudges, pain, alerts,
                     # analytics, me, consents, admin, ai
alembic/             # env + initial migration
scripts/             # seed.py, check_inactivity.py, export_openapi.py
tests/               # pytest suite (SQLite via aiosqlite)
openapi.json         # committed schema for client generation
```
