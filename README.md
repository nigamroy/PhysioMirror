# PhysioMirror

**Offline, gyro-calibrated 3D physiotherapy coaching on a standard Android smartphone.**

PhysioMirror turns a phone propped against a wall on the floor into a private, real-time biomechanical coach for unsupervised home rehab. It tracks 33 3D joints locally at 30–60 FPS, removes floor-tilt camera distortion using the phone's 6-axis IMU, coaches form faults out loud in Indian languages, and exports a 12 KB recovery summary card to the patient's physiotherapist on WhatsApp without saving any video.

> **Status:** the paragraph above is the full product vision. A working cross-platform app
> (Expo / React Native) with on-device pose tracking, voice coaching, a clinician dashboard and a
> live backend is in this repository today — see [What's built today](#whats-built-today). The
> IMU floor-tilt deskew, the WhatsApp doctor card, Tamil/Telugu/Kannada voice and the native
> Kotlin/CameraX pipeline are not built yet — see [In progress / planned](#in-progress--planned).

- **[Read the 9-Slide Concept & Architecture Deck (`PhysioMirror-Pitch-Deck.pdf`)](./PhysioMirror-Pitch-Deck.pdf)**
- **[View the Interactive Web Deck & Local Webcam Pose Harness (`nigamroy.github.io/PhysioMirror`)](https://nigamroy.github.io/PhysioMirror/)**
- **[Inspect the Core Kotlin 3D Kinematics & IMU Engine (`android-core/BiomechanicsEngine.kt`)](./android-core/BiomechanicsEngine.kt)**

[![PhysioMirror 9-Slide Concept Deck](./assets/deck-cover.png)](./PhysioMirror-Pitch-Deck.pdf)

---

## Why I am building this

After an ACL reconstruction, knee replacement, or frozen-shoulder diagnosis in India, most patients get two or three supervised clinic sessions and a printed sheet of stick-figure exercises. The actual recovery happens across 300+ unsupervised reps per week at home.

<!-- prettier-ignore -->
Clinical studies put unsupervised home-exercise non-adherence at **50–70%** (*Jack et al., Br J Sports Med*), and India has roughly **0.59 physiotherapists per 10,000 people**, concentrated in metro clinics at ₹600–₹1,500 per visit. When patients exercise alone without feedback, they unconsciously compensate around pain—letting the knee cave inward (medial valgus), arching the lower back, or rushing eccentric holds. Counting reps without catching those compensations reinforces bad motor patterns instead of healing them.

---

## What's built today

A working, end-to-end research prototype — the code in this repository:

- **Patient + caregiver app** — Expo / React Native (TypeScript strict). On-device
  pose tracking with **MediaPipe BlazePose** (33 landmarks) through a custom Nitro
  native module (`apps/mobile/modules/pose-landmarker`) fed by VisionCamera frames.
  No video leaves the phone; only derived metrics (angles, reps, scores, pain
  entries) sync, with offline-first queuing and idempotent retries.
- **Pure-TypeScript exercise engine** (`packages/exercise-engine`) — joint-angle
  math, 1-Euro smoothing, phase state machine, constraint evaluation, cue
  arbitration and per-rep scoring. Deterministic: no LLM in the measurement loop.
- **13 exercises** — 10 camera-scored (knee extension, heel slide, straight leg
  raise, mini squat, glute bridge, side-lying hip abduction, standing hip flexion,
  wall squat, calf raise, shoulder external rotation) + 3 guided timer-based
  isometrics. All limits come from the clinician's plan (`docs/EXERCISES.md`).
- **Voice coaching in English, Hindi and Marathi** via on-device text-to-speech
  (`expo-speech`), with the full UI localized en/hi/mr.
- **FastAPI + Neon Postgres backend** (`services/api`) — live on Cloudflare
  (Container behind a routing Worker): JWT auth, role guards, plans, sessions,
  pain, alerts, consents, account export/deletion.
- **Next.js clinician dashboard** (`apps/dashboard`) — live on Cloudflare: patient
  triage digest, plan authoring, adherence / ROM / pain charts, session
  drill-down with stick-figure replay of consented recordings, CSV export,
  printable report.
- **AI coach on Cloudflare Workers AI** — streaming chat (SSE) with patient-scoped
  tools, session summaries, weekly insights and a streaming clinician brief.
- **Tests** — ~840 JS unit tests across the workspace + ~150 pytest tests in
  `services/api`.
- **Replay mode** — no phone needed: the full coaching pipeline runs from recorded
  landmark fixtures (Settings → Developer menu).

### Feature detail

**Exercise tracking (patient app)**

- Full-screen camera session with glass UI overlays — live angle readout,
  animated rep ring, set counter, hold countdown, and a skeleton overlay
  color-coded per-joint against active form faults
- Phase-based rep engine (setup → lift → hold → lower → rest) with
  dwell/hysteresis constraint evaluation, severity-ranked cue arbitration,
  per-rep quality scoring, and tracking-loss grace/recovery handling
- Camera controls: torch, front/back flip, pause/resume, end session. Sessions
  start on the **front** camera (the patient sees the screen; ~2 m for full body)
  and analyse the full-width 4:3 frame
- "How to do it" walkthrough before each session: step pictures (~1 s each)
  with every step read aloud in the app language
- Spoken movement prompts every rep — "go" / "hold it there" / "come back",
  worded per exercise and timed by the rep state machine + the plan's hold time
- "How far" meter: fills from the plan's rest position to its target
  (`SessionTick.targetProgress`) and turns green on reaching it; reps/sets sit
  in the top bar so the legs and feet stay visible
- Positioning gate with a full-body silhouette guide and directional hints,
  spoken aloud (repeated while unresolved; "step into view" when no one is seen)
- Guided (timer-based) isometric exercises alongside camera-scored ones
- Optional consented landmark recording → clinician stick-figure replay
- Pain score (0–10 + optional body-location + note) captured before and
  after every session; post-session perceived-difficulty prompt
- Voice cues and on-screen guidance in English, Hindi, and Marathi,
  with a slower-voice option and a large-text accessibility preset
- Shareable session summaries, in-app notification inbox for clinician
  nudges, local exercise reminders, haptic feedback

**AI coach (Cloudflare Workers AI)**

- Streaming chat over SSE — token-by-token answers, a collapsible
  "Thought" card for model reasoning, tool-call chips, and a stop button
- Patient-scoped tools: today's plan, recent sessions, pain history,
  progress summary — all queried against the signed-in patient's own rows
- AI session summaries, weekly insights (localized en/hi/mr), and a
  streaming clinician brief on the dashboard
- Model fallback chain: `@cf/zai-org/glm-5.3-flash` →
  `@cf/moonshotai/kimi-k2.7-code` → `@cf/meta/llama-3.3-70b-instruct-fp8-fast`

**Engagement & guidance**

- Onboarding carousel, camera-setup checklist, exercise library with
  illustrated step-by-step guides
- Streaks, adherence ring, achievements/badges, session history with
  per-rep drill-down
- Account, privacy, consent, reminders, and data export/deletion settings

**Clinician dashboard**

- Digest page — attention-first patient triage (alerts, pending dosage
  requests, low-quality sessions), streaming AI clinician brief
- Verdict-first session summaries: per-rep quality strip, grouped faults,
  tracking-quality line, capability-vs-adherence split
- Stick-figure replay of consented landmark recordings (play/scrub/rep
  highlight), fault trends, plan change history
- Validated constraint-authoring form (no raw JSON), one-tap dosage
  approve/reject, multi-week protocol templates (apply-to-plan), CSV export
- Clinical session notes (patient-visible), send-nudge composer,
  printable patient report (save-as-PDF), 7/30/90-day fault windows
- Read-only caregiver experience for linked family members; caregivers can
  file dosage-change requests for clinician review
- Self-serve `self_user` role — wellness users can self-register and add
  exercises to their own plan

## In progress / planned

These parts of the vision above are **not yet implemented** in the app code:

- **6-axis IMU floor-tilt deskew** — fusing `Sensor.TYPE_ROTATION_VECTOR` with
  MediaPipe world landmarks to correct a floor-propped phone's tilt. The math is
  prototyped in [`android-core/BiomechanicsEngine.kt`](./android-core/BiomechanicsEngine.kt)
  but is not wired into the app.
- **12 KB WhatsApp doctor card** — exportable recovery summary image/PDF.
  (Today: shareable session summaries, CSV export and a printable report on the
  dashboard.)
- **Tamil, Telugu and Kannada voice** (today: English, Hindi, Marathi), plus the
  pitch-mapped depth tone and the "Stop" / "रुको" voice keyword.
- **Native Kotlin + Compose / CameraX pipeline** (today: Expo / React Native with
  VisionCamera and a native MediaPipe module).
- **Protocols not yet in the exercise catalog** — standing shoulder abduction,
  standing hip abduction, single-leg / tandem stance.

### 5-day prototype schedule (Dec 16 – Dec 20)

| Date       | Deliverable                                                                                                                                                 |
| :--------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Dec 16** | Native Kotlin + Compose APK with `CameraX` GPU stream and MediaPipe 33-joint 3D overlay at 45–60 FPS offline.                                               |
| **Dec 17** | Connect `TYPE_ROTATION_VECTOR` IMU deskew to [`BiomechanicsEngine.kt`](./android-core/BiomechanicsEngine.kt); validate `<4°` variance across `0°–20°` tilt. |
| **Dec 18** | Eyes-free audio engine (depth pitch tone + offline Hindi, Tamil, Telugu, Kannada & English TTS).                                                            |
| **Dec 19** | All 6 orthopedic protocols, Room local session store, and 12 KB WhatsApp clinical card PDF/PNG exporter.                                                    |
| **Dec 20** | Loose-clothing & backlight field testing, FPS/latency telemetry overlay, and 2-minute uncut live demo video.                                                |

## Repository layout

```
PhysioMirror-Pitch-Deck.pdf  9-slide concept & architecture deck
android-core/
  BiomechanicsEngine.kt      Kotlin IMU deskew, 1-Euro filter & knee-rehab FSM (prototype)
assets/
  deck-cover.png             Slide 01 visual preview
apps/
  mobile/          Patient + caregiver app (Expo / React Native, TypeScript strict)
    modules/pose-landmarker/  Custom Nitro module wrapping MediaPipe BlazePose
  dashboard/       Clinician web dashboard (Next.js App Router, OpenNext)
packages/
  exercise-engine/ Pure TypeScript: angles, smoothing, phase machine,
                   constraint evaluator, cue arbiter, rep scoring
  exercise-schema/ Zod schemas + types for exercise/constraint definitions
services/
  api/             FastAPI backend — production (Python 3.12, Neon Postgres,
                   JWT, AI via the routing Worker's env.AI proxy; deploys as
                   a Cloudflare Container)
  worker-api/      Same API on a Cloudflare Worker (Hono + D1 + Workers AI)
                   — FROZEN legacy (cutover done), kept for reference
  analysis/        (Phase 7) optional consented clip-analysis worker
fixtures/
  landmarks/       Synthetic + recorded pose landmark sequences (JSON)
docs/              Architecture, versions, exercises, assets, manual testing
  index.html       Interactive web deck + browser pose harness (GitHub Pages)
  PhysioMirror-Pitch-Deck.pdf
```

## Key architecture rules

1. Pose estimation runs **on the phone**. Camera video is never streamed to the
   backend — only landmark-derived metrics (angles, reps, scores, pain entries).
2. Exercise logic lives in `packages/exercise-engine`: pure TypeScript, no
   React Native dependencies, fully unit-testable with landmark fixtures.
3. Pose input is abstracted behind a `PoseSource` interface (live camera and
   JSON replay implementations). Everything above it is source-agnostic.
4. No Ultralytics YOLO or AGPL-licensed models/libraries. Pose uses MediaPipe
   BlazePose (Apache 2.0).
5. Privacy by default: no video leaves the device without explicit opt-in
   consent; consent records are stored; account export and deletion are
   supported (designed with India's DPDP Act 2023 in mind).
6. AI endpoints stream Server-Sent Events (`meta` / `thinking` / `tool` /
   `token` / `done` / `error`). Model reasoning travels a separate channel
   and never leaks into user-visible answers; tool calls only ever read the
   authenticated patient's own rows.

See `docs/ARCHITECTURE.md` for details.

## Prerequisites

- Node.js ≥ 20 and [pnpm](https://pnpm.io) 10 (`corepack enable && corepack prepare pnpm@10.33.0 --activate`)
- Python 3.12 and [uv](https://docs.astral.sh/uv/)
- Docker + Docker Compose (for Postgres and the API)
- For the mobile app: Android Studio SDK / Xcode and an Expo **development
  build** (the app does not run in Expo Go — it uses native pose/camera modules)

Exact pinned versions and the reasoning behind them: `docs/VERSIONS.md`.

## Quick start

```bash
# 1. Backend + database (API on http://localhost:8000, GET /health)
docker compose up --build --wait

# 2. Apply migrations + load seed data (first run only)
cd services/api
DATABASE_URL=postgresql+psycopg://rehabcoach:rehabcoach@localhost:5432/rehabcoach \
  uv run alembic upgrade head
DATABASE_URL=postgresql+psycopg://rehabcoach:rehabcoach@localhost:5432/rehabcoach \
  uv run python scripts/seed.py
cd ../..

# 3. JavaScript packages
pnpm install
pnpm -r test                     # ~840 unit tests across the workspace (+150 pytest in services/api)
pnpm -r typecheck
pnpm -r lint

# 4. API locally without Docker (optional)
cd services/api
uv sync --all-extras
uv run pytest
uv run uvicorn app.main:app --reload

# 5. Dashboard — http://localhost:3000
pnpm --filter @physiomirror/dashboard dev
#   sign in: clinician@rehabcoach.dev / Password123!

# 6. Mobile app — development build required (Expo Go can't run native pose)
cd apps/mobile
#   place pose_landmarker_lite.task per modules/pose-landmarker/README.md
pnpm --filter @physiomirror/mobile android     # builds + installs dev build
pnpm --filter @physiomirror/mobile start       # then run the dev client
#   patient: patient1@rehabcoach.dev / Password123!
#   caregiver: caregiver@rehabcoach.dev / Password123!
```

Seed users (all passwords `Password123!`): `clinician@`, `patient1@`,
`patient2@`, `caregiver@`, `admin@` `@rehabcoach.dev`. These exist **only in a
locally seeded database** — not on the live API. With the release APK, create an
account in the app ("New here? Create an account", password ≥ 8 characters;
"Personal wellness" can add exercises to its own plan from the Exercise library).

No physical phone? Everything above the `PoseSource` interface works through
**replay mode**: sign in as a patient → Settings → Developer menu → pick an
exercise × scenario fixture and the full coaching pipeline (positioning, rep
counting, voice + visual feedback, session summary) runs from recorded
landmark data. See `docs/MANUAL_TESTING.md` for the on-device checklist.

## Testing

| Package         | Command                                                         |
| --------------- | --------------------------------------------------------------- |
| exercise-engine | `pnpm --filter @physiomirror/exercise-engine test`              |
| engine fixtures | `pnpm --filter @physiomirror/exercise-engine generate:fixtures` |
| mobile          | `pnpm --filter @physiomirror/mobile test`                       |
| dashboard       | `pnpm --filter @physiomirror/dashboard test`                    |
| api             | `cd services/api && uv run pytest`                              |
| worker-api      | `pnpm --filter @physiomirror/worker-api test`                   |
| analysis        | `cd services/analysis && uv run pytest`                         |

## Deployment

Deployed Cloudflare resources keep their original `rehabcoach-*` names.

**Production is live on `services/api` (FastAPI)** — deployed as a
Cloudflare Container behind the `rehabcoach-api` routing Worker on account
`337c662fed500c2dff530141baaf75c9`, backed by Neon Postgres:

- API: `https://rehabcoach-api.rough-cell-383c.workers.dev`
- Dashboard: `https://rehabcoach-dashboard.rough-cell-383c.workers.dev`

AI endpoints (`/api/v1/ai/chat`, `/ai/session-summary`, `/ai/insights`,
`/ai/motivation`, `/ai/clinician-brief`) call Workers AI through the routing
Worker's **internal proxy** (`/internal/cf/...` → `env.AI` binding,
shared-secret bearer) — no public Cloudflare API token is needed. Same
model fallback chain and SSE contract
(`meta`/`thinking`/`tool`/`token`/`done`/`error`) as the worker
implementation. `alembic upgrade head` runs at container cold start.

```bash
cd services/api
pnpm exec wrangler deploy            # builds + pushes image, deploys Worker
# full runbook: docs/DEPLOY_FASTAPI.md
```

**`services/worker-api` is frozen** — it served production until the
cutover (Hono + D1 at `rehabcoach-worker-api.rough-cell-383c.workers.dev`)
and is kept for reference. Don't extend or redeploy it.

Dashboard redeploy: `pnpm --filter @physiomirror/dashboard run deploy`
(the `run` is required — bare `pnpm deploy` hits pnpm's built-in).

Point the apps at the deployed API:

```bash
# Mobile dev build (env is inlined at bundle time)
EXPO_PUBLIC_API_URL=https://rehabcoach-api.rough-cell-383c.workers.dev pnpm start

# Release builds read apps/mobile/.env.production — it already pins the URL
# above, so `cd apps/mobile/android && ./gradlew :app:assembleRelease`
# produces an APK pointed at the deployed API.

# Dashboard
NEXT_PUBLIC_API_URL=https://rehabcoach-api.rough-cell-383c.workers.dev pnpm dev
```

## Pre-commit hooks

```bash
uv tool install pre-commit   # or: pipx install pre-commit
pre-commit install
```

## Team

Nigam Roy, Prasad Dhanade, Pratiksha Ovhal — built for the **iQOO Builders Cup —
India Edition (HealthTech Track)**.

## License / disclaimer

> **Research prototype — not a certified medical device.** PhysioMirror is an
> adherence and form-tracking aid for prescribed exercises; it does not diagnose
> or prescribe. All exercise parameters must be set and reviewed by a qualified
> clinician. Nothing in this repository is medical advice.
