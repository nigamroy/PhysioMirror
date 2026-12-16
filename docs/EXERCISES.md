# Exercise definitions

> **Status: Phase 4 implemented.** The thirteen exercises below ship as
> typed `ExerciseDefinition` objects in
> `packages/exercise-engine/src/exercises/` with the defaults listed here.
> Every numeric default is marked `"requiresClinicianReview": true` in the
> definition — they are engineering starting points, not medical advice. A
> clinician's per-patient plan parameters always override them
> (`SessionOptions.ruleOverrides`).

Exercises are **JSON-shaped data, not code**. Each definition carries:

| Field                           | Meaning                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------- |
| `id`                            | Stable identifier (e.g. `seated_knee_extension`)                             |
| `displayNameKey`                | i18n message key — never a hardcoded string                                  |
| `side`                          | `left` \| `right` \| `both` (definitions ship left indices; the app mirrors) |
| `cameraView`                    | `side` \| `front` — required phone/patient orientation                       |
| `requiredLandmarks`             | BlazePose indices that must pass the visibility gate                         |
| `primaryAngle`                  | `{ a, vertex, b }` landmark indices; the rep-driving angle                   |
| `secondaryAngle`                | Optional second joint watched by the `keep_straight` rule                    |
| `rules`                         | Thresholds — spec names map to `ExerciseRules` keys as below                 |
| `parameters`                    | Free-form per-exercise values (sets, tempo, description key)                 |
| `constraints`                   | P1 constraint set; non-empty ⇒ the constraint path scores reps               |
| `primarySignal`                 | Signal driving the phase machine (defaults to `primaryAngle`)                |
| `increasing`                    | Phase-machine direction; `false` when the signal descends to target          |
| `guided`                        | Timer-only mode — no rep machine, constraints, reps, or faults               |
| `guidedWorkSec`/`guidedRestSec` | Guided work/rest interval lengths in seconds                                 |
| `guidedSets`                    | Guided set count fallback (`parameters.sets` is the shared field)            |
| `cues`                          | Instructional i18n keys for the guided timer UI                              |
| `trackingConfidence`            | Min per-device tracking confidence (P2 noise floor) — scored defs only       |
| `clinicalOnly`                  | `false` marks a definition wellness-safe for `self_user`; absent ⇒ clinical  |
| `requiresClinicianReview`       | Always `true`                                                                |

Spec rule names ↔ `ExerciseRules` keys: `angle_min` → `minAngleDeg`,
`angle_max` → `maxAngleDeg`, `hold_seconds` → `holdMs`,
`keep_straight` → `keepStraightToleranceDeg` + `keepStraightReferenceDeg`
(default 180°), `max_speed_deg_per_sec` → `maxSpeedDegPerSec`. Additional
rep-machine keys: `restAngleDeg`, `hysteresisDeg`, `startExcursionDeg`,
`returnToleranceDeg`, `targetAngleDeg`, `toleranceDeg`, `repTargetCount`.

## Initial exercise set

### 1. Seated knee extension (`seated_knee_extension`)

- **View:** side, seated. **Primary angle:** knee (hip 23 → knee 25 → ankle 27).
- **Movement:** from ~100° flexed, extend toward ~165°; hold; return.
- **Rules:** `targetAngleDeg` 165 (±8, hysteresis 4), `angle_max` 175
  (hyperextension ceiling → critical safety), `holdMs` 2000,
  `max_speed_deg_per_sec` 180, `repTargetCount` 10. `keep_straight` on the
  hip (shoulder→hip→knee) holds the seated ~95° posture ±15° — catches
  leaning back to cheat.
- `restAngleDeg` 100, `startExcursionDeg` 15, `returnToleranceDeg` 10.

### 2. Heel slide (`heel_slide`)

- **View:** side, lying supine. **Primary angle:** knee (23 → 25 → 27).
- **Movement:** from ~170° (near-full extension), slide the heel toward the
  body to ~110° flexion; return.
- **Rules:** `targetAngleDeg` 110 (±10, hysteresis 4), `angle_min` 85
  (over-flexion floor → critical safety), `max_speed_deg_per_sec` 120,
  `repTargetCount` 10. `keep_straight` on the hip (shoulder 11 → hip 23 →
  knee 25) holds ~180° ±15° so the rep is knee flexion, not hip hiking.
- `restAngleDeg` 170, `startExcursionDeg` 15, `returnToleranceDeg` 10.

### 3. Straight leg raise (`straight_leg_raise`)

- **View:** side, lying supine. **Primary angle:** hip (shoulder 11 → hip 23
  → knee 25); ~175° flat → ~140° at a ~40° raise.
- **Movement:** raise the straight leg to target, lower with control.
- **Rules:** `targetAngleDeg` 140 (±10, hysteresis 4), `angle_min` 115
  (raise cap → critical safety), `max_speed_deg_per_sec` 90,
  `repTargetCount` 10. `keep_straight` on the knee (hip 23 → knee 25 →
  ankle 27) holds 180° ±15° — the classic bent-knee cheat.
- `restAngleDeg` 175, `startExcursionDeg` 15, `returnToleranceDeg` 10.

### 4. Mini squat (`mini_squat`)

- **View:** side, standing. **Primary angle:** knee (23 → 25 → 27); ~170°
  standing → ~145° at prescribed depth.
- **Movement:** partial squat to target; return to standing.
- **Rules:** `targetAngleDeg` 145 (±10, hysteresis 4), `angle_min` 125 —
  a **depth limit**: falling below it means squatting deeper than prescribed
  → critical safety. `max_speed_deg_per_sec` 150, `repTargetCount` 10.
  `keep_straight` on the hip/trunk (11 → 23 → 25) holds ~175° ±35° to bound
  forward lean.
- `restAngleDeg` 170, `startExcursionDeg` 12 (shallow ROM), `returnToleranceDeg` 8.

## Phase 4 exercise set

Six more camera-scored definitions plus three guided/timer-only isometrics.
Every `deltaX`/`deltaY` signal and its `rules` band is in torso lengths, not
degrees — the placeholder-marker comment in each file says so.

### 5. Glute bridge (`glute_bridge`)

- **View:** side, supine. **Signal:** shoulder→hip→knee angle, ~138° → ~170°
  (`increasing: true`, 3 s hold).
- **Constraints:** `gb_arch` (hip pushed above the knee line — lumbar arch
  proxy, `deltaY` knee→hip, blocks hold), `gb_asymmetry` (inter-knee `deltaY`),
  `gb_rom` (extension floor while held).

### 6. Side-lying hip abduction (`side_lying_hip_abduction`)

- **View:** side, side-lying. **Signal:** shoulder→hip→knee angle, ~175° →
  ~150° (`increasing: false`, 2 s hold).
- **Constraints:** `slh_roll_forward` (knee `deltaX` collapses as the leg
  rolls into flexion, blocks hold), `slh_knee_bend`, `slh_rom`.

### 7. Standing hip flexion (`standing_hip_flexion`)

- **View:** front, standing. **Signal:** knee-vs-hip `deltaY` in torso
  lengths, −0.8 → 0.0 (`increasing: true`, 1 s hold).
- **Constraints:** `shf_pelvic_level` (inter-hip `deltaY`, blocks hold),
  `shf_trunk_lean` (inter-shoulder `deltaY`), `shf_height` (knee-height floor).

### 8. Wall squat (`wall_squat`)

- **View:** side, back against a wall. **Signal:** knee angle, ~168° → ~122°
  (`increasing: false`, 5 s hold). `angle_min` 95 is a **depth limit**.
- **Constraints:** `wsq_depth` (critical safety below 95°),
  `wsq_knees_forward` (knee `deltaX` past the toe), `wsq_shift` (hip `deltaX`
  weight shift), `wsq_rom`.

### 9. Calf raise (`calf_raise`)

- **View:** front, standing. **Signal:** heel-vs-toe `deltaY` in torso
  lengths (`increasing: true`, 1.5 s hold). **NOISE-FLOOR-GATED** — may be
  demoted to guided-only if P2 data shows heel jitter > ~0.03 torso-lengths.
- **Constraints:** `cr_knee_bend` (blocks hold), `cr_rise`. (`cr_inversion`
  was removed 2026-12-16: its heel↔toe `deltaX` band only passed a turned-out
  foot, so a correct front-view foot was cued every rep on device.)

### 10. Shoulder external rotation (`shoulder_external_rotation`)

- **View:** front, elbow tucked. **Signal:** wrist-vs-shoulder `deltaX` in
  torso lengths (`increasing: true`, 1.5 s hold) — a torso-normalized
  displacement, not a joint angle: frontal view foreshortens the elbow.
- **Constraints:** `ser_elbow_drift` (elbow `deltaX` off the torso, blocks
  hold), `ser_rom` (rotation floor while held).

### 11–13. Guided/timer-only isometrics

`quad_sets` (10 s work / 10 s rest), `glute_sets` (10/10), `ankle_pumps`
(30/15) — a camera cannot score a motionless contraction. `guided: true`
runs no phase machine, constraints, or rep claims; ticks carry
`phase: 'guided'` and the app drives intervals and counts them itself.
`rules.repTargetCount` is the interval target per set, `parameters.sets`
the set count. Guided defs carry instructional `cues` and no
`trackingConfidence` (the camera never scores them).

## Rep counting semantics

The ten scored definitions carry `constraints` and therefore run the P1
constraint path: a `setup → lift → hold → lower → rest` phase machine
driven by `primarySignal` (`increasing` sets the direction), a per-frame
constraint evaluator (`dwellMs` to enter a violation, `exitMargin`
hysteresis to leave it — one `FaultEvent` per episode), a cue arbiter
(one cue at a time, category-ranked, cooldowns, pause-session escalation
after three corrections per rep), and a per-rep `RepScore`. A
`blocksHold` violation pauses the hold timer without resetting it; an
`invalidatesRep` violation leaves the rep uncounted but logged
(`counted: false`).

Definitions without `constraints` keep the legacy path:
`idle → moving_to_target → holding → returning → rep_complete`, with
hysteresis at both boundaries: the target zone is entered at
`target ± (tolerance − hysteresis)` and exited at `target ± (tolerance +
hysteresis)`; a rep only counts after returning within `returnToleranceDeg`
of `restAngleDeg`, and a new attempt needs a `startExcursionDeg` move away
from rest. `holdMs` must elapse inside the zone before the rep can complete.
Reps that overshoot a safety limit still complete (marked `valid: false`
with the violation codes on the `RepResult`) unless an unfinished `holdMs`
keeps them out-of-zone — then they abort with `REP_INCOMPLETE`.

## Fixture scenarios

`packages/exercise-engine`'s generator (`src/fixtures/generate.ts`, run via
`npm run generate:fixtures`) has generic angle-pose builders only for the
initial four definitions (`hasPoseBuilder` filters the catalog); the Phase-4
definitions are covered by the programmatic fixtures in
`tests/phase4Definitions.test.ts` instead. For each built exercise it writes
into
`fixtures/landmarks/{exerciseId}/{scenario}.json`: `correct_reps` (3),
`too_shallow` (3 attempts, 0 counted), `exceeds_max` (safety events every
attempt; counted only where no hold is prescribed), `bent_secondary`
(keep_straight form events, 3 counted), `dropout` (first rep uncounted +
`TRACKING_LOST`, then 2 counted), `jitter` (gaussian noise, exactly 3
counted). Each file carries an `expected` block asserting the replay
contract; engine tests replay every fixture through `ExerciseSession`.
