# @physiomirror/dashboard

Clinician-facing dashboard for PhysioMirror (Phase 6).

> Research prototype — not a certified medical device.

## Stack

- Next.js (App Router) + React 19, TypeScript strict
- Tailwind CSS v3.4 (matches the mobile app's NativeWind v4 / Tailwind 3.4 pairing)
- Recharts for ROM / pain trend charts
- Vitest + Testing Library (jsdom) for tests
- `openapi-typescript` for generating API types from the FastAPI schema

## Pages

| Route                      | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/login`                   | Clinician sign-in (email + password → `POST /auth/login`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `/`                        | Redirects to `/patients` when signed in, else `/login`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `/patients`                | Linked patients with a 14-day adherence badge and a severity-coloured unacknowledged-alert badge                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `/patients/[id]`           | Patient detail: profile, active plan + `plan_items` table, sessions table (reps, valid %; expanded rows show telemetry, stick-figure replay and a "Clinical notes" composer — `GET/POST /sessions/{id}/notes`, `DELETE /notes/{id}`), ROM trend chart (per plan item, with selector), pain trend chart, alerts inbox with Acknowledge. Header actions: "Print report" link, "Send encouragement" nudge composer (`POST /patients/{id}/nudges`, encouragement/check-in/form-tip presets + ≤500-char free text). The capability panel carries its own 7/30/90-day fault-window presets |
| `/patients/[id]/report`    | Printable patient report — header + plan period, adherence summary, per-exercise quality, pain trend (with pain locations), recent fault groups, plan items. "Print / Save as PDF" calls `window.print()`; `@media print` rules hide the app chrome and force a white background                                                                                                                                                                                                                                                                                                     |
| `/patients/[id]/plan/edit` | Plan editor: create (`POST /plans`) or update (`PUT /plans/{id}`) a plan. Per item: exercise template dropdown, side, sets, reps, hold, frequency/day, plus parameter-override fields generated dynamically from each template's `definition.rules` keys. The UI flags that choosing clinical limits is the clinician's responsibility. An "Apply protocol" panel (`GET /protocol-templates` → `POST /plans/{id}/apply-protocol`) replaces the plan with a protocol's week-by-week schedule; unreviewed protocols carry an amber "clinician review required" badge                   |

Authenticated pages live in the `src/app/(authed)` route group, which wraps
them in `<AuthGuard>` (redirects to `/login` when signed out; shows a
"clinicians only" screen for non-clinician roles) and `<AppShell>` (header
with disclaimer ribbon + user menu, sidebar nav).

## Auth approach & tradeoff

Auth is fully client-side:

- `POST /auth/login` returns an access token (30 min) + refresh token (7 d).
- Tokens are stored in `localStorage` (`src/lib/session.ts`); an
  `AuthProvider` context (`src/components/auth-provider.tsx`) restores the
  session on load via `GET /auth/me`, transparently retrying through
  `POST /auth/refresh` when the access token has expired.
- `AuthGuard` gates the app pages; `api.*` methods in `src/lib/client.ts`
  attach `Authorization: Bearer <token>`.

**Tradeoff:** tokens in `localStorage` are readable by any JavaScript running
on this origin, so a successful XSS could steal them. The production-grade
approach — an httpOnly, SameSite cookie minted by the API or a BFF layer —
is deliberately out of scope for this research prototype. All API calls are
made directly from the browser (`NEXT_PUBLIC_API_URL`), so the API must allow
CORS from the dashboard origin.

## Commands

```bash
pnpm dev        # next dev on http://localhost:3000
pnpm build      # production build
pnpm start      # serve the production build
pnpm lint       # eslint (flat config, eslint-config-next)
pnpm typecheck  # tsc --noEmit
pnpm test       # vitest run
pnpm api:types  # generate src/lib/api-types.ts from ../../services/api/openapi.json
```

## Deployment (Cloudflare Workers via OpenNext)

The app is prepared for Cloudflare Workers with
[`@opennextjs/cloudflare`](https://opennext.js.org/cloudflare):

```bash
pnpm preview    # opennextjs-cloudflare build + local workerd preview on :8787
pnpm deploy     # opennextjs-cloudflare build + wrangler deploy
pnpm upload     # build + upload a new version without deploying
pnpm cf-typegen # regenerate cloudflare-env.d.ts binding types
```

- `wrangler.jsonc` — worker `rehabcoach-dashboard`, `main: .open-next/worker.js`,
  `ASSETS` binding on `.open-next/assets`, `nodejs_compat` +
  `global_fetch_strictly_public` flags, `WORKER_SELF_REFERENCE` service binding.
- `open-next.config.ts` — adapter config (R2 incremental cache is commented
  out; create a bucket + `NEXT_INC_CACHE_R2_BUCKET` binding to enable ISR caching).
- `.env.production` — inlined at build time; sets `NEXT_PUBLIC_API_URL` to the
  deployed API worker. `next build` loads it automatically, so `pnpm deploy`
  needs no extra env vars. To point elsewhere, edit it or export
  `NEXT_PUBLIC_API_URL` before deploying.
- `.dev.vars` — `NEXTJS_ENV=development` for local `preview` only (gitignored).
- `public/_headers` — long-lived `Cache-Control` for `/_next/static/*`.

The API must allow CORS from the dashboard's workers.dev origin (see the auth
tradeoff note above).

## Environment

Copy `.env.example` to `.env.local` and adjust `NEXT_PUBLIC_API_URL` if the
API service is not on the default `http://localhost:8000`. Production builds
use `.env.production` instead (see the deployment section).

## Tests

`vitest` + jsdom + Testing Library, with the API client module mocked.
Coverage:

- `page.test.tsx` — root redirect + disclaimer
- `login.test.tsx` — form submit, token storage, error path
- `patients.test.tsx` — list renders adherence + alert badges
- `patient-detail.test.tsx` — profile, plan items, sessions, both Recharts
  charts (fixed `width`/`height`, no `ResponsiveContainer`, so they render
  under jsdom)
- `plan-editor.test.tsx` — payload builder + add-item flow produces the
  correct `POST /plans` body; edit flow uses `PUT`
- `protocol-panel.test.tsx` — protocol list, week preview expand,
  apply posts `client_request_id`, 422 inline error, unreviewed badge,
  quiet 403/404 + non-clinician hiding
- `alerts.test.tsx` — Acknowledge calls the API and reports back
- `patient-report.test.tsx` — report sections render from fixtures, print
  button calls `window.print`
- `session-notes.test.tsx` — note list, composer posts `client_request_id`,
  author-only delete, quiet 403
- `nudge-composer.test.tsx` — kind selector + preset chips, sends
  `client_request_id`, 403 inline error
- `capability-panel.test.tsx` — also covers the 7/30/90-day fault-window
  presets (refetches `fault-trends?days=`)

## Seeded demo credentials

From `services/api/scripts/seed.py` — sign in as
`clinician@rehabcoach.dev` / `Password123!` to see two linked patients with
plans, sessions, and pain entries.
