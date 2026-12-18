# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Behavioral Guidelines (reduce common LLM coding mistakes)

> Merge with the project rules in AGENTS.md. Biases toward caution over speed; for trivial tasks, use judgment.

### 1. Think before coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

- State assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

### 2. Simplicity first

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility"/"configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it. Ask: "Would a senior engineer say this is overcomplicated?"

### 3. Surgical changes

**Touch only what you must. Clean up only your own mess.**

- Don't "improve" adjacent code, comments, or formatting; don't refactor what isn't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it — don't delete it.
- Remove imports/variables/functions that YOUR changes made unused; don't remove pre-existing dead code unless asked.
- The test: every changed line should trace directly to the user's request.

### 4. Goal-driven execution

**Define success criteria. Loop until verified.**

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"
- For multi-step tasks, state a brief plan with a verify step per item. Strong success criteria let you loop independently; weak criteria ("make it work") require constant clarification.

**Working if:** fewer unnecessary diff lines, fewer rewrites from overcomplication, and clarifying questions come before implementation rather than after mistakes.

## Build & Dev Commands

```bash
# Workspace (pnpm 10, Node ≥ 20)
pnpm install
pnpm -r test                     # ~840 unit tests across the workspace (+150 pytest in services/api)
pnpm -r typecheck
pnpm -r lint
pnpm format:check                # prettier — CI enforces this

# Backend (Python 3.12, FastAPI) — or just: docker compose up --build --wait
cd services/api
uv sync --all-extras
uv run alembic upgrade head      # run migrations
uv run python scripts/seed.py    # seed demo users (Password123!)
uv run pytest                    # FastAPI suite
uv run uvicorn app.main:app --reload   # :8000, GET /health

# Worker API (Hono + D1, same /api/v1 contract)
cd services/worker-api
pnpm exec wrangler d1 migrations apply rehabcoach-d1 --local
pnpm exec wrangler dev --local   # :8787

# Dashboard (Next.js App Router)
pnpm --filter @physiomirror/dashboard dev    # :3000

# Mobile (Expo dev build — NOT Expo Go; native pose module)
cd apps/mobile
#   place pose_landmarker_lite.task per modules/pose-landmarker/README.md
pnpm --filter @physiomirror/mobile android   # builds + installs dev build
pnpm --filter @physiomirror/mobile start     # Metro dev client

# Release APK (env pinned by apps/mobile/.env.production)
cd apps/mobile/android && ./gradlew :app:assembleRelease

# No phone? Settings → Developer menu → replay mode runs the full
# coaching pipeline from landmark fixtures.
```

Seed users (all `Password123!`): `clinician@`, `patient1@`, `patient2@`, `caregiver@`, `admin@` `@rehabcoach.dev`.
**Local dev only** — they do not exist on the live API (login returns 401, checked
2026-12-16), and must not be seeded there (the password is public). On a phone
against the live API, register in the app (patient / caregiver / Personal wellness;
password ≥ 8 chars). Clinician accounts are not self-registrable.

## Architecture

**pnpm monorepo: 2 apps + 1 engine package + 3 services.**

### Mobile (`apps/mobile/`)

- Expo SDK 57 / React Native 0.86, Expo Router, TypeScript strict, NativeWind
- **Pose pipeline**: VisionCamera v5 frame → custom Nitro module
  (`modules/pose-landmarker`, MediaPipe BlazePose) → `PoseSource` →
  `exercise-engine` → rep/form events → voice + visual feedback
- **Offline-first sync**: sessions/pain queue locally and push with
  `client_request_id` idempotency when online
- **i18n**: en/hi/mr via i18next; `en.json` is the source of truth
- **AI coach** (`app/(app)/coach.tsx`): `expo/fetch` `ReadableStream` →
  incremental SSE parser → trickle-reveal renderer (buffers deltas, types
  ~3 chars/30ms), Thought card for reasoning, tool chips, AbortController stop
- **Screen shell** (`components/Screen.tsx`): safe-area + scroll wrapper;
  adds keyboard-height bottom inset to scrollable screens on Android
  (edge-to-edge disables `adjustResize`)

### Exercise engine (`packages/exercise-engine/`)

- Pure TypeScript, zero RN/DOM deps: angle math, smoothing, rep state
  machine, form rules → `FeedbackEvent`s consumed by voice + UI
- Tested against synthetic + recorded landmark fixtures (`fixtures/landmarks/`)

### FastAPI (`services/api/`) — production backend, LIVE

- Python 3.12 async FastAPI + SQLAlchemy + Alembic + Neon Postgres
- Deployed as a **Cloudflare Container** behind the `rehabcoach-api` routing
  Worker at `https://rehabcoach-api.rough-cell-383c.workers.dev`
- AI endpoints call Workers AI through the routing Worker's internal proxy
  (`/internal/cf/accounts/{acct}/ai/run/{model}` → `env.AI` binding,
  shared-secret bearer) — no public Cloudflare API token. Same model
  fallback chain + SSE contract as the worker implementation.
- `alembic upgrade head` runs at container cold start.

### Worker API (`services/worker-api/`) — FROZEN (cutover done)

- Hono on Cloudflare Workers + D1 (SQLite). Served production until the
  FastAPI cutover; still deployed but no longer fronted by the apps —
  do NOT extend or redeploy it.

### Dashboard (`apps/dashboard/`)

- Next.js App Router deployed via OpenNext on Cloudflare Workers
- Clinician: plans, adherence/ROM/pain charts, alert filters, session
  drill-down, CSV export, streaming AI clinician brief

## Key Patterns

- **Derived metrics only**: the backend never sees video — only angles,
  reps, scores, pain entries
- **SSE contract**: `meta`/`thinking`/`tool`/`token`/`done`/`error`;
  cached + fallback responses emit the same shape
- **Idempotent sync**: mutations carry `client_request_id`; server
  dedupes retries
- **Clinician-set parameters**: exercise limits come from
  `plan_item.parameter_overrides`, never hardcoded as advice
- **Replay mode**: every screen above `PoseSource` is testable without a
  camera via JSON fixtures

## Deployment

Deployed Cloudflare resources keep their original `rehabcoach-*` names.

- **API (FastAPI)**: LIVE at `https://rehabcoach-api.rough-cell-383c.workers.dev`
  — Docker image → Cloudflare Container on account
  `337c662fed500c2dff530141baaf75c9`, `pnpm --filter @physiomirror/api deploy`
  (routing Worker in `services/api/worker/`). Neon Postgres for
  `DATABASE_URL`; AI via the internal `env.AI` proxy (see above).
  `alembic upgrade head` runs at container start.
  Full runbook: `docs/DEPLOY_FASTAPI.md`.
- **Worker API**: frozen at `rehabcoach-worker-api.rough-cell-383c.workers.dev`.
  Cutover done — do not extend or redeploy.
- **Dashboard**: LIVE at `https://rehabcoach-dashboard.rough-cell-383c.workers.dev`
  — `pnpm --filter @physiomirror/dashboard run deploy` (note: `run` is required,
  bare `pnpm deploy` hits pnpm's built-in).
- **Mobile**: release APK via Gradle (see commands); install with
  `adb install -r`. Requires `pose_landmarker_lite.task` bundled.

## CI Safety Rules

**Every change must pass `.github/workflows/ci.yml`:**

1. **JS job** — `pnpm -r lint`, `pnpm -r typecheck`, `pnpm -r test`,
   `pnpm format:check`
2. **API job** — ruff, mypy, pytest on `services/api`

**When changing shared surfaces:**

- New `/api/v1` path → `services/api` (the production backend) +
  `openapi.json` updated; worker-api is frozen — never port there
- DB schema change → Alembic migration (canonical, Neon); D1 frozen — no
  new migrations
- Docs drift is a defect — update `README.md` / `docs/` / this file in the
  same commit as the change they describe
- New user-visible string → `en.json` + `hi.json` + `mr.json`
- New AI tool → `aiTools.ts` with patient-JWT scoping + a stream test
- New model → keep the fallback chain ordering + capability gates
  (tools only to function-calling models, `reasoning_effort` only to
  `@cf/zai-org/*`)

## Database

Local dev: Postgres 16 via docker-compose (`rehabcoach`/`rehabcoach`).
Production: **Neon Postgres** (`rehabcoach` project, aws-us-east-2) —
the D1 database is frozen with the legacy worker. 23 tables: `users`,
`patient_profiles`, `clinician_profiles`, `care_links` (permissions,
granted_by, expires_at, revoked_at lifecycle),
`exercise_templates` (`clinical_only` — filtered for `self_user`),
`plans`, `plan_items`, `sessions`, `rep_results`,
`pain_entries`, `alerts`, `consents`, `refresh_tokens`, `ai_summaries`,
`ai_cache`, `form_event`, `session_rep`, `plan_change`,
`session_recording` (`expires_at` retention, 90d default),
`dosage_request`, `protocol_template`, `session_note` (clinician
annotations; patient can read own), `nudge` (clinician→patient messages)
— `sessions`/`pain_entries`/`dosage_request`/`session_note`/`nudge`
carry `client_request_id` for idempotent sync. Alembic in
`services/api/alembic/versions/` is the canonical schema; D1 migrations
in `services/worker-api/migrations/` are frozen.
Notable newer endpoints: `GET /sessions/lookup?client_request_id=`,
`GET /protocol-templates`, `POST /plans/{id}/apply-protocol`,
`POST /care-links/{id}/revoke`, `POST /admin/purge-recordings`,
`GET|POST /sessions/{id}/notes`, `DELETE /notes/{id}`,
`GET /nudges`, `POST /patients/{id}/nudges`, `POST /nudges/{id}/read`.
Auth rate limiting: `/auth/login` + `/auth/register` capped at
`AUTH_RATE_LIMIT_ATTEMPTS` per `AUTH_RATE_LIMIT_WINDOW_SECONDS` per IP
(429 + `Retry-After`); in-memory, per-process.
