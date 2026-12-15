# @physiomirror/exercise-engine

Pure-TypeScript exercise engine for PhysioMirror: joint-angle geometry,
landmark smoothing, a per-rep state machine, rule evaluation, and session
orchestration over BlazePose pose frames.

> **Status: Phase 1 implemented.** The full pipeline is functional and tested:
> positioning checks, the rep state machine (hysteresis + holds), rule
> evaluation, session orchestration, the four-exercise catalogue, and the
> deterministic landmark-fixture generator.

## Purity rule

This package has **zero runtime dependencies** and must never import React
Native, DOM, or Node APIs. Pose data arrives as plain `PoseFrame` objects via
a `PoseSource` implemented by the consuming app. Everything here must stay
unit-testable with plain landmark fixtures — if a change needs the camera,
it belongs in `apps/mobile`, not here.

## Layout

```
src/
  types.ts         Core types: Landmark, PoseFrame, BLAZEPOSE indices,
                   FeedbackEvent, RepState, ExerciseDefinition,
                   SessionSummary, PoseSource
  geometry.ts      jointAngle, segmentAngleVertical/Horizontal  [implemented]
  smoothing.ts     OneEuroFilter, LandmarkSmoother              [implemented]
  visibility.ts    requiredLandmarksVisible gate                [implemented]
  positioning.ts   assessCameraPosition + PositioningMonitor    [implemented]
  repMachine.ts    RepStateMachine (hysteresis, holds, Reps)    [implemented]
  rules.ts         RuleEngine + evaluateRules → FeedbackEvent[] [implemented]
  session.ts       ExerciseSession pipeline + SessionSummary    [implemented]
  exercises/       EXERCISE_DEFINITIONS catalogue (4 exercises,
                   all requiresClinicianReview: true)
  fixtures/        makeLandmark / makePoseFrame builders +
                   generate.ts synthetic-fixture generator
                   (exported as @physiomirror/exercise-engine/fixtures)
scripts/           generate-fixtures.mjs — writes generated fixtures to
                   the repo-level fixtures/landmarks/ directory
tests/             Vitest suites for every implemented module
```

## Scripts

| Command                  | What it does                                     |
| ------------------------ | ------------------------------------------------ |
| `pnpm build`             | Emit `dist/` (ESM + `.d.ts`) via tsc             |
| `pnpm typecheck`         | `tsc --noEmit` over `src` + `tests`              |
| `pnpm test`              | `vitest run`                                     |
| `pnpm test:coverage`     | `vitest run --coverage` (v8, 90% thresholds)     |
| `pnpm lint`              | `eslint .` (flat config, typescript-eslint)      |
| `pnpm generate:fixtures` | build, then write `fixtures/landmarks/**/*.json` |

## Usage sketch

```ts
import { jointAngle, BLAZEPOSE, requiredLandmarksVisible } from '@physiomirror/exercise-engine';
import { makePoseFrame } from '@physiomirror/exercise-engine/fixtures';

const frame = makePoseFrame(0);
if (requiredLandmarksVisible(frame, [BLAZEPOSE.LEFT_KNEE])) {
  const kneeDeg = jointAngle(
    frame.landmarks[BLAZEPOSE.LEFT_HIP],
    frame.landmarks[BLAZEPOSE.LEFT_KNEE],
    frame.landmarks[BLAZEPOSE.LEFT_ANKLE],
  );
}
```
