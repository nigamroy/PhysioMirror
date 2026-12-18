# Manual testing

> Exact, step-by-step manual test scripts for things that cannot be
> covered by automated tests. Sections below are filled in as features
> land.

## What needs a real device

Anything touching the camera, on-device pose inference, or voice output
cannot be verified in CI or by the agent. Everything is built to be
exercised through `ReplaySource` first (Jest + the in-app developer
menu); live camera verification happens on a physical Android phone.

## Phase 4 — live exercise screen

### 1. Prerequisites

1. **Model file** (required, gitignored — ~5 MB):

   ```sh
   cd apps/mobile
   mkdir -p modules/pose-landmarker/android/src/main/assets
   curl -o modules/pose-landmarker/android/src/main/assets/pose_landmarker_lite.task \
     https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
   ```

   Optional higher-accuracy model:

   ```sh
   curl -o modules/pose-landmarker/android/src/main/assets/pose_landmarker_full.task \
     https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task
   ```

   `expo prebuild` warns when no `.task` file is present; the app still
   builds but the exercise screen shows the "model missing" banner in
   live mode.

2. **Dev build** on a physical Android device (arm64 recommended — pose
   inference on an emulator is technically possible but too slow to be
   useful):

   ```sh
   cd apps/mobile
   npx expo prebuild --platform android
   npx expo run:android --device
   ```

3. **Backend reachable from the phone** for live-plan sessions:
   `EXPO_PUBLIC_API_URL` must be the dev machine's LAN IP (not
   `localhost`), both devices on the same network. Replay mode does
   **not** need the backend or a signed-in account beyond reaching the
   settings screen.

### 2. Replay mode (no camera, no backend) — run this first

The developer menu is the primary verification path.

1. Open the app → **Settings** → **Developer menu** (visible in `__DEV__`
   builds only).
2. Pick an exercise (`heel_slide`, `mini_squat`,
   `seated_knee_extension`, `straight_leg_raise`) and a scenario, then
   **Start replay**.
3. Expected per scenario:

   | Scenario         | Expected                                                                                                            |
   | ---------------- | ------------------------------------------------------------------------------------------------------------------- |
   | `correct_reps`   | Rep counter reaches `3/3`, session completes, summary card shows 3 completed reps.                                  |
   | `too_shallow`    | Reps stall below target; form banner appears; session does not complete on its own (End session → aborted summary). |
   | `exceeds_max`    | Red joint highlighting + safety banner + safety voice cue; summary shows safety violations.                         |
   | `bent_secondary` | Secondary joint turns amber with a form banner.                                                                     |
   | `dropout`        | "Tracking lost" form feedback when landmarks drop below visibility.                                                 |
   | `jitter`         | No double-counted reps despite noisy landmarks.                                                                     |

4. While replaying, verify: the skeleton overlay draws all 33 landmarks
   and bones over the stage, the amber "REPLAY" badge shows the scenario
   name, the primary angle readout updates, and the rep counter shows
   `n/target`.

### 3. Live camera mode

1. Sign in, open the active plan, tap an exercise → **Start**.
2. **Camera permission**: first launch shows the OS prompt.
   - Deny → the screen shows a permission message with a **Grant** button
     and a **Back** button; no crash, no black screen.
   - Grant → camera preview appears.
3. **"How to do it" walkthrough** (after the pain step): the exercise's
   step pictures loop ~1 s each while every numbered step is read aloud,
   then "Now stand in front of the camera…". **I'm ready — start** skips
   ahead; **Hear it again** restarts the narration. Voice off in Settings →
   no narration, manual start only.
4. **Positioning phase** (starts on the **front** camera — prop the phone
   upright and stand ~2 m away for full-body exercises): a banner at the top reads the current
   positioning instruction (e.g. "Step back so your whole body is
   visible"). The same instruction is **spoken** when it changes and
   repeated every 3 s while unresolved; with nobody in view the app says
   "Step in front of the camera so it can see you". Move until the
   assessment reports ready — the app says "Good, you're in position…",
   the session starts automatically and the banner clears.
5. **Skeleton overlay**: all 33 landmarks + bone connections drawn on
   the preview. The primary tracked joint is coloured:
   - **Green** — inside the prescribed angle range.
   - **Amber** — form issue (e.g. secondary joint off, tracking lost).
   - **Red** — safety violation (angle beyond limits, too fast).
     Colour persists ~1.5 s after the violation clears, then returns to
     green.
6. **Rep counter**: increments once per completed rep (`n/target`).
   Each rep is voiced: an exercise-specific "go" prompt at rest (e.g. calf
   raise: "Rise up onto your toes"), "Hold it there" on reaching the target,
   and the "back" prompt ("Slowly lower your heels") once the plan's hold
   time has passed — each at most once per rep (`RepPhasePrompter`).
   The top bar shows reps/sets and a **How far** bar that fills toward the
   plan target and turns green on reaching it; the bottom holds only the
   camera controls so the legs and feet stay visible.
   Deliberately jitter at the threshold — no double counts.
7. **Feedback banner**: latest cue appears at the bottom of the stage —
   red for safety, amber for form, blue for progress — and auto-clears
   after ~3 s.
8. **Completion**: at the rep target the session ends, a summary card
   shows completed/target reps and peak angle, and the session is
   uploaded (`Uploading…` → `Uploaded`). With the backend unreachable,
   `Upload failed` shows instead — the session itself still completes.

### 4. Voice cues (all three languages)

1. Settings → language: **English**, **हिन्दी**, **मराठी** map to
   `en-IN`, `hi-IN`, `mr-IN` voice output.
2. Enable **Speak rep counts** in Settings → each rep is spoken
   ("Three"). Disable it → rep counts are silent but safety/form cues
   still speak.
3. Trigger a safety event (move beyond the max angle — or replay
   `exceeds_max`): the safety cue **interrupts** any cue currently
   speaking. A form cue never interrupts a safety cue.
4. Rate limiting: rapid repeated events produce at most one cue every
   ~1.5 s; the same cue does not repeat within ~3 s.

### 5. Full model variant

The `MediaPipeLiveSource` accepts a model variant (`lite` | `full`).
With `pose_landmarker_full.task` placed in
`modules/pose-landmarker/android/src/main/assets/` (see §1), construct
the source with `'full'` — the Kotlin impl loads
`pose_landmarker_<variant>.task` from merged library assets. Verify the
logcat line `Creating PoseLandmarker (pose_landmarker_full.task, GPU
delegate)`.

### 6. Known limitations / things to check on device

- The Nitro plugin (`modules/pose-landmarker`) has **not been run on a
  physical device yet** — the first device run must validate:
  `detectPose` returns 33 landmarks, GPU delegate initialises (logcat
  `HybridPoseLandmarker`), and frames flow at ~15 fps.
- **Orientation / overlay check** (fix from 2026-12-16, not yet
  device-verified): stand upright facing the phone held portrait, then
  run `adb logcat -s HybridPoseLandmarker`. The one `first pose:` line
  per detector must show `upright=` with width < height, hip (23/24)
  `y` < knee (25/26) `y` < ankle (27/28) `y`, and visibilities `v=`
  above 0. Expected `Creating PoseLandmarker` once per session, not
  repeatedly (repeats = detector being rebuilt). On screen, the skeleton
  must sit on the body, including at the left/right edges (the overlay
  maps through the preview's cover crop).
- If the landmarker fails to create (model missing, module not linked)
  the screen shows the red "model missing" banner over the stage instead
  of crashing.
- VisionCamera v5 frame output runs `detectPose` synchronously on the
  worklet thread; watch for jank on low-end devices and re-tune
  `LIVE_FRAME_INTERVAL_MS` in
  `apps/mobile/src/pose/MediaPipeLiveSource.ts` if needed.

## Phase 5 — pain tracking, offline outbox, reminders, progress

### 1. Pain before / after a session

1. Sign in as a patient with an active plan → open an exercise → **Start
   exercise**.
2. A pain step appears **before** the camera/positioning view: pick a
   0–10 score (optional note) or **Skip**. Submitting stores a
   `timing: 'before'` pain entry (session_id is null — the session does
   not exist server-side yet).
3. Finish (or abort) the session → a second pain step appears before the
   summary card. Its entry is `timing: 'after'` and links `session_id`
   when the session already synced (see §2 for the offline case).
4. The summary card shows reps done/target, best angle, time-in-range,
   form-correction count, the before/after pain scores, and a synced /
   pending indicator dot.

### 2. Offline outbox (SQLite)

The app writes every session + pain entry to a local `outbox` table
**first**, then uploads. Triggers: enqueue, app foreground, connectivity
regain (NetInfo).

- [ ] **Airplane-mode session**: enable airplane mode, run a full live
      session. Summary shows the amber "waiting to sync" state; home +
      progress show the pending badge with the queued count.
- [ ] **Reconnect**: disable airplane mode → badge clears within seconds;
      `GET /api/v1/sessions` + `/pain-entries` show exactly one record
      each. (`client_request_id` is sent but the API does not dedupe yet —
      a retry after an ambiguous timeout can double-post; verify no
      duplicates appear in the normal reconnect path.)
- [ ] **Badge tap** forces a retry (`retryAll`, resets dead-lettered rows
      after 8 failed attempts).
- [ ] Pain `after` recorded while offline has `session_id: null` — the
      link is best-effort (documented limitation).

### 3. Reminders (local notifications)

- [ ] **Settings → Daily exercise reminders** ON → OS permission prompt;
      granting schedules one daily reminder per required session —
      `max(frequency_per_day)` across plan items, spread evenly
      09:00–19:00 (e.g. frequency 2 → 09:00 + 19:00; no plan → single
      09:00). Denied permission shows an alert and leaves the toggle off.
- [ ] Toggle OFF cancels all scheduled reminders.
- [ ] Change `frequency_per_day` on the plan → reminders reschedule when
      the home screen next loads the plan.
- [ ] Tapping a notification deep-links to the home screen
      (`physiomirror://` → `/home`). Verify on Android: notifications use
      the `exercise-reminders` channel.

### 4. Progress screen

- [ ] **Home → Progress** shows this-week adherence (completed vs planned
      from `/analytics/adherence`), ROM trend + pain trend charts (first
      plan item for ROM), and recent sessions.
- [ ] **Log pain** (patient only) opens the ad-hoc 0–10 entry →
      `timing: 'adhoc'`, and the pain trend chart picks it up on refresh.
- [ ] Empty states render when a patient has no sessions/pain data yet.
- [ ] **Caregiver**: caregiver home → Progress opens the same screen with
      `?patientId=` — read-only (no pain logger, no sync badge).

## Recording landmark fixtures

The developer menu's **Noise floor** screen (Sanchalan P2-T1) already
records `PoseFrame` JSON in fixture format — it writes
`noise-floor-<timestamp>.json` to the app's documents directory after a
stationary capture.

Live exercise sessions also record their landmark sequence automatically
(Sanchalan P3-T5): frames captured during the positioning and coaching
phases are decimated to ≤15 fps and saved on session end to
`<documents>/session-recordings/<client_request_id>.json` in the same
fixture shape (`scenario: 'recorded'`, plus `repRanges`, `uploadable`,
`truncated`). The file is always kept for on-device stick-figure replay;
`uploadable` is true only when the recording-upload consent flag is set
(Settings → Privacy → "Share session recordings", or the dev menu toggle).
When consent is granted, the recording uploads through the outbox once the
session row has synced (`POST /api/v1/sessions/{server_id}/recording`) and
the local file is deleted; the developer menu lists each recording with its
upload state (pending / uploaded / failed) and an Export (OS share sheet)
action while the file is still on disk.

A full replay capture tool (Phase 4) will extend this
to exercise sessions saved into `fixtures/landmarks/`. After adding or
regenerating fixtures, refresh the mobile manifest:

```sh
cd apps/mobile && node scripts/gen-fixture-manifest.js
```

Steps for capturing and sanitizing a recording (no identifiable
imagery — landmarks only) will be documented here.
