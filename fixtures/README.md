# Landmark fixtures

Synthetic and recorded BlazePose landmark sequences used to test
`packages/exercise-engine` and to drive `ReplaySource` in the mobile app's
developer menu.

## Format

Each fixture is a JSON file:

```jsonc
{
  "exerciseId": "seated_knee_extension",
  "scenario": "correct_reps", // correct_reps | too_shallow | exceeds_max |
  // bent_secondary | dropout | jitter
  "fps": 30,
  "expected": {
    // Replay contract: what an ExerciseSession must produce from this file.
    "repCount": 3,
    "minSafetyEvents": 0,
    "minFormEvents": 0,
  },
  "frames": [
    {
      "timestampMs": 0,
      "landmarks": [
        { "x": 0.5, "y": 0.5, "z": 0.0, "visibility": 0.99 },
        // ... exactly 33 entries, MediaPipe BlazePose order
      ],
    },
  ],
}
```

`x`, `y` are normalized image coordinates; `z` is relative depth;
`visibility` ∈ [0, 1]. Frames with `visibility < 0.6` on a required landmark
are gated out by the engine.

## Generating

`packages/exercise-engine` ships a deterministic fixture generator
(`src/fixtures/generate.ts`) producing the six scenarios per exercise:

```
cd packages/exercise-engine
npm run generate:fixtures   # builds dist/, then writes fixtures/landmarks/**
```

Generated fixtures are committed — they are test inputs. Regenerate and
commit whenever skeleton models or exercise defaults change. Recorded
fixtures come from the mobile app's capture tool — they contain landmarks
only, never imagery.
