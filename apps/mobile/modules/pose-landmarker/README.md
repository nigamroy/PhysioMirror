# @physiomirror/pose-landmarker

VisionCamera **v5** frame-processor plugin that runs BlazePose landmark
detection on-device via Google's MediaPipe `tasks-vision` library
(Apache-2.0). It is a **Nitro module**: JS creates a `PoseLandmarker`
hybrid object which is callable synchronously from the frame-processor
worklet thread — camera pixels never cross the JS bridge.

```
useFrameOutput({ onFrame(frame) {
  'worklet'
  const landmarks = landmarker.detectPose(frame, frame.timestamp / 1e6)
  ...
  frame.dispose()
}})
```

## Model files (required, gitignored)

MediaPipe `.task` models are ~5–30 MB and are **not** committed. Download
at least the lite model before building:

```sh
# Android — library assets merge into the app APK automatically
curl -o modules/pose-landmarker/android/src/main/assets/pose_landmarker_lite.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task

# optional, higher accuracy
curl -o modules/pose-landmarker/android/src/main/assets/pose_landmarker_full.task \
  https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task
```

**iOS:** `.task` files must be added to the _app target's_ bundle
resources — after `npx expo prebuild`, drag `pose_landmarker_lite.task`
into the Xcode project (target membership: the app), or add it via the
app's `ios/` directory. `HybridPoseLandmarker` also looks in the module
bundle as a fallback.

## Layout

| Path                          | Purpose                                                                                |
| ----------------------------- | -------------------------------------------------------------------------------------- |
| `src/PoseLandmarker.nitro.ts` | Nitro spec (`PoseLandmarker` + `PoseLandmarkerFactory`)                                |
| `nitrogen/generated/**`       | Generated C++/Kotlin/Swift glue — committed, regenerate with `npx nitrogen`            |
| `android/`                    | Gradle library + Kotlin impl wrapping `PoseLandmarker` (VIDEO mode, GPU→CPU fallback)  |
| `ios/`                        | Podspec + Swift impl wrapping `MediaPipeTasksVision`                                   |
| `app.plugin.js`               | Expo config plugin: `aaptOptions.noCompress` for `.task` files + missing-model warning |

## Status

The wiring (spec → nitrogen → Kotlin/Swift → JS) is complete and
typechecked, but the native code paths have **not been run on a physical
device yet** — see `docs/MANUAL_TESTING.md` for the device checklist.
