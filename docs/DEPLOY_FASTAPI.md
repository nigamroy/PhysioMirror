# Deploy: FastAPI on Cloudflare Containers (decision D1)

The FastAPI app (`services/api`) runs as a **Cloudflare Container** fronted by a
thin routing Worker (`rehabcoach-api`). Neon Postgres provides `DATABASE_URL`;
AI endpoints call Workers AI over REST. Once the secrets below exist, deploy is
one command: `pnpm --filter @physiomirror/api deploy`.

## Topology

```
client → rehabcoach-api.rough-cell-383c.workers.dev (Worker, worker/index.ts)
       → ApiContainer Durable Object (getRandom over ≤3 instances)
       → container :8000 → docker-entrypoint.sh
           → alembic upgrade head   (fails → non-zero exit → instance restarts)
           → uvicorn app.main:app
```

- `services/api/Dockerfile` — python:3.12-slim + uv, non-root `appuser`.
- `services/api/wrangler.jsonc` — `containers`, DO binding, `vars`,
  `triggers.crons` (daily `0 3 * * *` ≈ 08:30 IST).
- `services/api/worker/index.ts` — `Container` subclass + fetch router +
  `scheduled` handler. The cron wakes one container and calls
  `POST /api/v1/internal/maintenance` (bearer = the `CF_AI_API_TOKEN` shared
  secret), which runs the inactivity alert sweep and the expired-recording
  purge — the same work as the admin endpoints + `scripts/check_inactivity.py`.

## Prerequisites

1. **Workers Paid plan** on account `337c662fed500c2dff530141baaf75c9`
   (Containers require it).
2. **wrangler auth**: `pnpm exec wrangler login` in `services/api`, or export
   `CLOUDFLARE_API_TOKEN`.
3. **Docker running** locally — `wrangler deploy` builds `./Dockerfile` and
   pushes the image to the Cloudflare registry.
4. **Neon Postgres**: create a project + database. Neon gives
   `postgresql://user:pass@host/db?sslmode=require`; the app needs the
   SQLAlchemy psycopg driver scheme:
   `postgresql+psycopg://user:pass@host/db?sslmode=require`

## Secrets the user must provide

| Secret            | Where it comes from                                            | `wrangler secret put` |
| ----------------- | -------------------------------------------------------------- | --------------------- |
| `DATABASE_URL`    | Neon connection string, `postgresql+psycopg://` scheme         | yes                   |
| `JWT_SECRET_KEY`  | `openssl rand -hex 32`                                         | yes                   |
| `CF_AI_API_TOKEN` | `openssl rand -hex 32` — shared secret, NOT a Cloudflare token | yes                   |

`CF_AI_API_TOKEN` is deliberately NOT a real Cloudflare API token: the
routing Worker holds an `AI` binding and exposes
`/internal/cf/accounts/{acct}/ai/run/{model}` (same path shape as the
public REST API), validating `Authorization: Bearer` against this secret.
The same secret is forwarded into the container as its bearer, so one
`wrangler secret put` wires both sides — no token to rotate. The
container's `CF_AI_BASE_URL` var points it at the proxy.

Non-secret `vars` are already in `wrangler.jsonc`: `APP_ENV=production`,
`CF_AI_BASE_URL` (internal AI proxy),
`CF_ACCOUNT_ID=337c662fed500c2dff530141baaf75c9`,
`CORS_ORIGINS=https://rehabcoach-dashboard.rough-cell-383c.workers.dev`,
`SAFETY_VIOLATION_THRESHOLD`, `INACTIVITY_ALERT_DAYS`. Add an origin to
`CORS_ORIGINS` (comma-separated) if the dashboard moves to a custom domain.

## Deploy sequence

```bash
cd services/api

# 1. Set secrets (each prompts for the value)
pnpm exec wrangler secret put DATABASE_URL
pnpm exec wrangler secret put JWT_SECRET_KEY
pnpm exec wrangler secret put CF_AI_API_TOKEN

# 2. Deploy — builds + pushes the image, deploys the routing Worker,
#    provisions the container and the ApiContainer DO.
pnpm exec wrangler deploy        # or: pnpm --filter @physiomirror/api deploy
```

The container runs `alembic upgrade head` on every cold start, so schema
migrations apply automatically — a failed migration exits non-zero and the
instance restarts rather than serving a stale schema.

### Seed exercise templates (production)

Templates are data, not migrations — seed the engine's catalog:

```bash
pnpm --filter @physiomirror/exercise-engine build
node --input-type=module -e \
  "import {EXERCISE_DEFINITIONS} from './packages/exercise-engine/dist/exercises/index.js'; \
   console.log(JSON.stringify(EXERCISE_DEFINITIONS))" > /tmp/exercise-defs.json
cd services/api
DATABASE_URL='postgresql+psycopg://…neon…' uv run python scripts/seed_templates.py /tmp/exercise-defs.json
```

### Optional: seed demo users (dev/local only — shared password!)

```bash
cd services/api
DATABASE_URL='postgresql+psycopg://…' uv run python scripts/seed.py
```

## Smoke test

```bash
API=https://rehabcoach-api.rough-cell-383c.workers.dev

curl -fsS $API/health            # → {"status":"ok"}
curl -fsS $API/api/v1/health     # → {"status":"ok"} (DB-backed)

# Authenticated endpoint — the seed users are NOT on the live database (login
# returns 401; checked 2026-12-16), so use an account registered through the app
# (or POST /api/v1/auth/register), then call /auth/me:
TOKEN=$(curl -fsS -X POST $API/api/v1/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"<your-test-account>","password":"<its-password>"}' \
  | python3 -c 'import sys,json; print(json.load(sys.stdin)["access_token"])')
curl -fsS $API/api/v1/auth/me -H "authorization: Bearer $TOKEN"

# SSE contract (requires CF_AI_API_TOKEN): expect meta → token… → done
curl -fsS -N -X POST $API/api/v1/ai/chat \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"messages":[{"role":"user","content":"hello"}]}'
```

Note: the first request after `sleepAfter` (10 min idle) cold-starts the
container — measured ~10–11s (image boot + `alembic upgrade head` +
uvicorn); warm requests are ~1s. The mobile app's first API call of a
session can hit this — retry rather than assuming the API is down.

## Cutover checklist (B-3)

1. `apps/mobile/.env.production` → `EXPO_PUBLIC_API_URL=$API` (rebuild the
   release APK; delete
   `android/app/build/generated/assets/react/release/index.android.bundle`
   first — Gradle doesn't treat env files as bundle inputs).
2. `apps/dashboard/.env.production` → `NEXT_PUBLIC_API_URL=$API`, then
   `pnpm --filter @physiomirror/dashboard deploy`.
3. End-to-end check: login, session sync, pain entry, `/api/v1/ai/*` stream.
4. Freeze `services/worker-api` — leave deployed, stop extending it.

## Rollback

The Worker API stays deployed and unchanged. To roll back, point the clients
back at `https://rehabcoach-worker-api.rough-cell-383c.workers.dev`
(revert the two `.env.production` files, redeploy dashboard / rebuild APK).
No action needed on the container side — idle instances sleep and stop
billing; `wrangler delete` removes the Worker if desired.

## Troubleshooting

- `pnpm exec wrangler containers list` — instance state.
- `pnpm exec wrangler tail` — routing-Worker logs; container logs appear in
  the Cloudflare dashboard → Containers.
- `pnpm exec wrangler ssh` — shell into a running instance.
- 503s right after deploy usually mean a missing secret or a failed
  migration (check `DATABASE_URL` scheme is `postgresql+psycopg://`).
