# AGENTS.md — PhysioMirror project rules

Project rules for AI coding agents working in this repository. CLAUDE.md
imports this file (`@AGENTS.md`); the behavioral guidelines there apply too.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

`apps/dashboard` runs Next.js **16** — breaking changes vs training data
(async `params`/`searchParams`, removed APIs, caching defaults). Read the
relevant guide in `node_modules/next/dist/docs/` before writing dashboard
code. Heed deprecation notices.

<!-- END:nextjs-agent-rules -->

---

## Non-negotiable product rules

### Clinical positioning

- This is a **research prototype, not a certified medical device**. Never
  write copy, code, or docs that imply clinical certification.
- **No hardcoded clinical thresholds presented as medical advice.** Every
  joint-angle limit, rep target, hold time, and pain-alert threshold must
  come from the clinician's plan (`plan_item.parameter_overrides` /
  template rules) or be visibly marked as needing clinician review.
- Exercise feedback strings are generic coaching cues (`feedback.form.*`),
  never diagnoses or clinical judgments.

### Privacy & consent

- Pose estimation runs **on-device only**. Never stream camera frames,
  raw video, or full landmark sequences to the backend. Only derived
  metrics (angles, reps, scores, pain entries) sync.
- Optional clip upload is behind explicit opt-in consent
  (`consents` table). Do not bypass or default-enable it.
- Account export + hard deletion must keep working (DPDP Act 2023 design).
- Never commit secrets, API keys, or patient data to the repository.

### AI endpoints

- `/api/v1/ai/*` streams SSE with the contract `meta` / `thinking` /
  `tool` / `token` / `done` / `error`. Keep every producer (live stream,
  cached response, fallback chain) emitting this same contract.
- **Reasoning (`thinking`) is a separate channel — it must never be
  concatenated into answer tokens or stored into user-visible insight
  text.** Parse failures degrade to the next model or `ai_unavailable`,
  never to raw model output.
- Model fallback chain: `@cf/zai-org/glm-5.3-flash` →
  `@cf/moonshotai/kimi-k2.7-code` →
  `@cf/meta/llama-3.3-70b-instruct-fp8-fast`. `reasoning_effort` is only
  sent to `@cf/zai-org/*` models (others reject it). Tool definitions are
  only sent to models that support function calling.
- Patient AI tools (`get_todays_plan`, `get_recent_sessions`,
  `get_pain_history`, `get_progress_summary` in
  `services/worker-api/src/aiTools.ts`) must only ever query the
  authenticated patient's rows — the patient id comes from the JWT, never
  from model arguments.
- Streaming failures after headers commit become in-band SSE `error`
  events, not HTTP status changes.

---

## AI Response Rules

### 1. Verification

- Do not present guesses or speculation as fact.
- If something cannot be confirmed, say: "I cannot verify this." or
  "I do not have access to that information."

### 2. Uncertainty Labels

All uncertain or generated content must be labeled:

- `[Inference]` — logically reasoned but not confirmed by source
- `[Speculation]` — possible but unconfirmed scenario
- `[Unverified]` — information without a reliable source

If any part of an answer is unverified, the entire output must be labeled.

### 3. Sources

- Only quote real, verifiable documents.
- No fabricated sources or references.
- When quoting, provide direct source context (link or excerpt).

### 4. Inference Chaining

- Do not chain inferences — one inference cannot serve as proof for another.
- Each inference or speculation must be separately labeled.

### 5. Restricted Language

Do not use these terms unless directly quoting from a source:

- "Prevent", "Guarantee", "Will never", "Fixes", "Eliminates", "Ensures that"

### 6. Error Correction

If any rule above is broken, immediately respond:

> Correction: I made an unverified claim. That was incorrect.

---

## Code Rules

- **Before making any change, fully plan what files need to be
  created/modified and why. State the plan explicitly before writing code.**
- Read the actual file before making any changes — nothing should be guessed.
- Write minimal, productive code. Remove dead code, avoid verbosity.
- This is a real research prototype — all code must be functional, never
  stubbed or faked.
- **Provider / model integration rule (MANDATORY).** Any change touching
  how we call an external API — Workers AI model IDs or params
  (`reasoning_effort`, `thinking`, tool-call shapes, SSE delta fields),
  MediaPipe Tasks Vision options, VisionCamera APIs, Expo/RN native APIs —
  MUST start with reading the upstream documentation for the exact model /
  surface being changed. Do NOT extrapolate from a sibling model, the SDK
  source, or memory. Workers AI rejects unknown params per-model (a
  `thinking` object valid for GLM breaks Kimi/Llama), and RN worklet rules
  fail only at release-runtime. Cite the doc URL in a comment next to any
  derived constant set.
- **Docs are part of every change.** Update `README.md`, `docs/` (`ARCHITECTURE.md` /
  `ASSETS.md` / `MANUAL_TESTING.md` / `DEPLOY_FASTAPI.md` / `EXERCISES.md`),
  and these rules files (`AGENTS.md` / `CLAUDE.md`) whenever the thing they
  document changes — same commit as the code. Stale docs count as a defect:
  deployment status, live URLs, test counts, and architecture notes must
  reflect reality, not history.

## Workflow Rules (MANDATORY)

- **Plan-first is the default.** Any task with 3+ steps starts with an
  explicit written plan (files to create/modify + why) before any edit.
  Track it with a todo list. If something goes sideways mid-task, STOP and
  re-plan rather than pushing through.
- **Use subagents to protect the main context.** Offload research,
  codebase sweeps, and parallel implementation to subagents — one focused
  task per subagent, disjoint file sets.
- **Self-improvement loop.** Every correction the user gives becomes a
  one-line rule in `tasks/lessons.md`. Review `tasks/lessons.md` at the
  start of every session. Keep it terse — 100 high-signal lines beat 800
  noisy ones.
- **Verification before "done".** Never mark a task complete without
  proving it works (run the test, the build, the endpoint — show the
  output). Would a staff engineer approve this? Verification is what
  separates done from "probably done".
- **Autonomous bug fixing.** Given a bug — logs, a stack trace, a failing
  test — find the ROOT CAUSE and fix it. No temporary patches, no
  "this might work".
- **Every new user message → re-plan + todo update.** When the user sends
  a new instruction mid-task, immediately capture it in the todo list,
  update the plan, and keep tracking everything implemented — don't
  absorb it silently.

### Three core principles (apply to every change)

1. **Simplicity first** — the smallest diff that fully solves the problem
   wins.
2. **No laziness** — find root causes, never band-aids. A
   `try/except: pass` that hides a bug is worse than the bug.
3. **Minimal impact** — touch only what's necessary. Don't refactor
   adjacent code, rename things, or "tidy up" outside the task's scope.

---

## CI/CD Rules (MANDATORY)

- **Every change must pass `.github/workflows/ci.yml` locally before
  committing:**
  1. JS job — `pnpm -r lint`, `pnpm -r typecheck`, `pnpm -r test`,
     `pnpm format:check`
  2. API job — `cd services/api && uv run ruff check && uv run mypy &&
uv run pytest`
- **Paired-surface checklist — a change is not done until every surface
  is updated in the same commit:**
  - New `/api/v1` path → `services/api` (the production backend) +
    `openapi.json` updated. `services/worker-api` is **frozen — cutover
    done**, do not port new paths there
  - DB schema change → Alembic migration in `services/api/alembic/versions/`
    (canonical, Neon Postgres in production). D1 migrations are frozen with
    the worker — no new ones
  - New user-visible string → `en.json` + `hi.json` + `mr.json` (en is
    source of truth; flag consent/pain/exercise copy for native review)
  - New AI tool → `aiTools.ts` scoped to the JWT patient + a stream test
  - New model in the AI chain → keep fallback ordering + capability gates
    (tools only to function-calling models; `reasoning_effort` only to
    `@cf/zai-org/*`) + doc-cited params
  - New mutation endpoint → accepts `client_request_id` for idempotent
    offline sync
- **Migrations must be idempotent** — guard `CREATE TABLE`/`ADD COLUMN`
  for re-runs (`IF NOT EXISTS`, existence checks).
- **Deploy sequence:** verify tests green → build + deploy the FastAPI
  container (`pnpm --filter @physiomirror/api deploy`; `alembic upgrade head`
  runs at container start — see `docs/DEPLOY_FASTAPI.md`) → smoke-test the
  live endpoint with curl before reporting done. Dashboard:
  `pnpm --filter @physiomirror/dashboard run deploy`. A deploy isn't done until
  the live endpoint answers correctly. The Worker API is frozen — never
  redeploy it.
- **Release APK:** `apps/mobile/.env.production` pins the deployed API
  URL. Gradle does NOT treat env files as bundle inputs — after any env
  or JS-facing change, delete
  `android/app/build/generated/assets/react/release/index.android.bundle`
  before `assembleRelease`, or a stale bundle ships (a localhost URL once
  shipped to the phone this way). Verify the built bundle: 0 hits for
  `localhost:8000`, ≥1 for the production API URL.
- **`requirements`/lockfile changes:** resolve before committing —
  `uv sync --locked` / `pnpm install --frozen-lockfile` must succeed.

## Mobile / React Native Rules

- **No JS closures or Remote Function calls inside Reanimated worklets.**
  Worklets may only touch shared values and module constants — use
  `runOnJS(fn)(value)` with a plain function reference. A synchronous
  `runOnJS` of a JS closure killed the release build
  (`[Worklets] Tried to synchronously call a Remote Function`). This class
  of bug does NOT appear in jest — audit worklets by reading them.
- **Keyboard:** Expo edge-to-edge makes `adjustResize` a no-op — the IME
  overlays the window. Scrollable screens get a keyboard bottom inset
  from `Screen.tsx` (`keyboardDidShow` → `endCoordinates.height`); do NOT
  add insets to `scroll={false}` screens (the coach pads its composer
  itself — `KeyboardAvoidingView` under-measures Gboard's toolbar on
  Android, hence the manual `paddingBottom`).
- **Never call parent setState during render** (e.g. inside `useMemo`) —
  defer with `setTimeout(..., 0)` or an effect. `LivePoseCamera` had this
  bug: `onPluginError` inside `useMemo`.
- `packages/exercise-engine` is **pure TypeScript** — no React Native or
  DOM imports. It is tested against landmark fixtures, not the camera.
- `PoseSource` abstraction: everything above it (rep counting, feedback,
  session summary) must work in replay mode with JSON fixtures.
- Jest hides real-device failure modes (worklet crashes, keyboard insets,
  camera, haptics). For those areas, "tests pass" is necessary but NOT
  sufficient — verify on-device or say so explicitly.

## Security Rules

- **Auth on every route.** New endpoints must require JWT and honor role
  guards (`useRoleGuard` on mobile; `require_role`/`get_current_*` on the
  backends). `/api/v1/admin/*` stays behind the seed/admin token.
- **Data isolation** — EVERY query returning user data filters by the
  authenticated principal (patient/caregiver link/clinician assignment).
  No exceptions — equivalent of tenant isolation.
- **Input bounds** — numeric query params (`days`, `limit`, `offset`)
  get bounds; all user text gets sanitized/validated by schema.
- **No raw exceptions to clients** — generic error messages outward, log
  details server-side. AI parse failures → `ai_unavailable`, never raw
  model output.
- **Secrets** — JWT_SECRET, seed tokens, Workers AI keys only via
  `wrangler secret` / env files; `.env*` with real values never commits
  (`.env.production` is committed ONLY because it contains the public
  worker URL — never put secrets in it).
- **Webhook/callback hygiene** — validate any inbound signature scheme;
  don't fabricate verification.
- **Consent** — clip upload and any new data capture require an explicit
  consent record first.

## Styling Rules

- Dashboard: Tailwind **v3.4** (NOT v4 — no `oklch` requirements, no
  v4-only syntax), Next.js 16 App Router, OpenNext/Cloudflare.
- Mobile: NativeWind v4 (`className` props); shared tokens in
  `tailwind.config`. No inline hex colors for themed surfaces — use the
  slate/sky/amber palette already in use.
- Generated raster assets get transparent backgrounds via the `rembg`
  pipeline before bundling (see `docs/ASSETS.md`); icons/splash stay
  opaque. Never ship an illustration with a baked-in background box.
