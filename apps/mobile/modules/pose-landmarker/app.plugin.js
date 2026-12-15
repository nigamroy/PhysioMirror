/**
 * Expo config plugin for @physiomirror/pose-landmarker.
 *
 * Registered in apps/mobile/app.json as a local plugin path
 * (`./modules/pose-landmarker`). It does two things:
 *
 * 1. Android: adds `task`/`tflite` to `aaptOptions.noCompress` in the app
 *    build.gradle so MediaPipe model files ship uncompressed (faster mmap
 *    loading, recommended by MediaPipe docs).
 * 2. Warns at prebuild time when no `pose_landmarker_*.task` model file is
 *    present in the module's Android assets — the app still builds, but
 *    live pose detection fails at runtime with a clear error.
 *
 * Native linking itself is handled by React Native autolinking (the
 * package is a `link:` dependency with a react-native.config.js, a
 * podspec, and an android/build.gradle) — no plugin needed for that.
 */

const { withAppBuildGradle, WarningAggregator } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

/** @param {import('@expo/config-plugins').ExpoConfig} config */
function withPoseLandmarker(config) {
  // Warn early if the model files are missing (they are gitignored).
  const assetsDir = path.join(__dirname, 'android', 'src', 'main', 'assets');
  const hasModel =
    fs.existsSync(assetsDir) && fs.readdirSync(assetsDir).some((f) => f.endsWith('.task'));
  if (!hasModel) {
    WarningAggregator.addWarningAndroid(
      'pose-landmarker',
      'No pose_landmarker_*.task model file found in ' +
        'modules/pose-landmarker/android/src/main/assets — live pose ' +
        'detection will fail at runtime. See modules/pose-landmarker/README.md.',
    );
  }

  return withAppBuildGradle(config, (mod) => {
    const marker = 'pose_landmarker_no_compress';
    if (mod.modResults.contents.includes(marker)) {
      return mod;
    }
    // Insert an aaptOptions block inside the android {} section.
    mod.modResults.contents = mod.modResults.contents.replace(
      /android\s*\{/,
      `android {\n    // ${marker}: MediaPipe .task/.tflite models must not be compressed\n    aaptOptions {\n        noCompress += ["task", "tflite"]\n    }\n`,
    );
    return mod;
  });
}

module.exports = withPoseLandmarker;
