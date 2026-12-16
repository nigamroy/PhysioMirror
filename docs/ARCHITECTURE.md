# Architecture

PhysioMirror is a clinician-supervised home rehabilitation system. This document
describes the system shape and the rules that every phase must preserve.

## Components

```
┌──────────────────────┐         ┌──────────────────────┐
│   apps/mobile        │         │   apps/dashboard     │
│   Expo / React Native│         │   Next.js App Router │
│                      │         │                      │
│  Camera (VisionCamera│         │  Clinician: plans,   │
│  + BlazePose on      │         │  adherence, ROM &    │
│  device)             │         │  pain trends, alerts │
│        │             │         │                      │
│  PoseSource ─────────┤         │                      │
│   ├─ MediaPipeLive   │         │                      │
│   └─ ReplaySource    │         │                      │
│        │ PoseFrame   │         │                      │
│  packages/exercise-  │         │                      │
│  engine (pure TS)    │         │                      │
└────────┬─────────────┘         └──────────┬───────────┘
         │ metrics only                     │
         │ (angles, reps, scores, pain)     │
         ▼                                  ▼
┌──────────────────────────────────────────────────────┐
│   services/api — FastAPI + PostgreSQL                │
│   JWT auth, RBAC (patient/clinician/caregiver/       │
│   admin/self_user)                                   │
│   alert rules, consent records, export & deletion    │
└──────────────────────────────────────────────────────┘
         ▲ (Phase 7, opt-in only)
┌──────────────────────┐
│  services/analysis   │  consented clip → RTMPose angle report →
│  clip worker         │  delete video
└──────────────────────┘
```

## Non-negotiable rules

1. **Pose stays on the phone.** Live camera frames never reach the backend.
   The API receives only derived metrics: joint angles, rep results, session
   summaries, and pain entries. Phase 7's clip upload is a separate,
   explicitly-consented exception.
2. **Exercise logic is pure TypeScript** in `packages/exercise-engine`. No
   React Native imports, no I/O. It consumes `PoseFrame`s and emits typed
   feedback events (`messageKey`s — the app translates them).
3. **`PoseSource` abstraction.** `MediaPipeLiveSource` (camera) and
   `ReplaySource` (JSON fixtures) are interchangeable above the interface;
   everything is developed and tested through `ReplaySource`.
4. **Licensing.** MediaPipe BlazePose (Apache 2.0) only. No Ultralytics YOLO,
   nothing AGPL.
5. **Privacy by default.** Consent records in the `consents` table; account
   data export and hard delete endpoints; design follows India's DPDP Act 2023
   (consent, purpose limitation, erasure).

## Data flow — a live exercise session

0. After the pain check, `ExerciseWalkthrough` shows the step pictures
   (~1 s each) and reads each `instructions.<id>.stepN` aloud before the camera.
1. App loads the patient's plan item (exercise definition + clinician-set
   parameter overrides).
2. `PositioningCheck` confirms required landmarks are visible/stable (engine default 1 s;
   the app passes 0.5 s)
   and produces corrective instructions otherwise — shown on screen and
   spoken via `PositioningPrompter` (`src/voice/positioningPrompter.ts`),
   since a back-camera user cannot see the screen.
3. Each `PoseFrame` → aspect-ratio correction (`correctFrame` — MediaPipe
   normalizes x by width and y by height, so all engine math runs on
   `CorrectedFrame`s; raw frames fail typecheck) → tracking gate
   (`tracking → grace → lost`, `view_mismatch`; dropout grace holds the
   last good frame, a longer blackout suspends scoring and aborts the
   in-flight rep) → One Euro smoothing → joint angles → rep pipeline →
   feedback events. Definitions carrying `constraints` run the P1 path
   (`setup → lift → hold → lower → rest` phase machine + dwell/hysteresis
   constraint evaluator + cue arbiter + per-rep score); definitions
   without them keep the legacy rep state machine
   (`idle → moving_to_target → holding → returning → rep_complete`) and
   rule engine, which still runs alongside for telemetry. Distances
   normalize by `torsoLength` (shoulder→hip) so metrics are body-relative,
   not pixel-relative.
4. Events drive voice cues (priority queue, rate-limited) and the skeleton
   overlay colours (green / amber / red).
5. Session summary + rep results + pain entries queue locally in SQLite and
   sync to the API when online; server-side alert rules evaluate on ingest.

## Trust boundaries

- The app is untrusted input: the API re-validates roles, care links, and
  score ranges, and owns alert generation. Inactivity alerts and the
  expired-recording purge run on a daily Worker cron that calls the
  secret-gated `POST /api/v1/internal/maintenance` route (see
  `docs/DEPLOY_FASTAPI.md`).
- Clinical limits are data (per-patient plan parameters), never code.
  Exercise-definition defaults are placeholders flagged
  `requiresClinicianReview: true`.

## Repo map

See `README.md`. The exercise-engine specification is in `docs/EXERCISES.md`;
version pins and rationale in `docs/VERSIONS.md`; manual device-testing steps
in `docs/MANUAL_TESTING.md`.
