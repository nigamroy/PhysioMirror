import type { HybridObject } from 'react-native-nitro-modules';
import type { Frame } from 'react-native-vision-camera';

/** A single BlazePose landmark in normalized image coordinates. */
export interface PoseLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/**
 * Native BlazePose landmark detector.
 *
 * The implementation wraps Google's MediaPipe `tasks-vision`
 * `PoseLandmarker` in VIDEO running mode: frames are consumed on the
 * VisionCamera frame-processor thread and returned as 33 normalized
 * landmarks (or an empty array when no person is detected).
 *
 * Call {@link detectPose} only from a frame processor (worklet thread) —
 * it is synchronous and takes ~5–15 ms on a mid-range device.
 */
export interface PoseLandmarker extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  /**
   * Detect the pose in one camera {@linkcode Frame}.
   *
   * @param frame The VisionCamera frame (unwrapped to `CMSampleBuffer` /
   *              `ImageProxy` natively — pixels never cross the bridge).
   * @param timestampMs Monotonic timestamp in milliseconds. MediaPipe
   *                    VIDEO mode requires strictly increasing values.
   * @returns 33 normalized landmarks in BlazePose order, or an empty
   *          array when no pose was found in the frame.
   */
  detectPose(frame: Frame, timestampMs: number): PoseLandmark[];

  /** Which model variant this instance runs ('lite' | 'full' | 'heavy'). */
  readonly variant: string;
}

/**
 * Factory for {@linkcode PoseLandmarker} instances (Nitro hybrid objects
 * cannot take constructor arguments, so creation goes through a factory).
 */
export interface PoseLandmarkerFactory extends HybridObject<{ ios: 'swift'; android: 'kotlin' }> {
  /**
   * Create a detector for the given model variant. The matching
   * `pose_landmarker_<variant>.task` file must exist in the app assets
   * (Android) / main bundle (iOS) — see README for the download command.
   * Throws when the model file is missing or the delegate fails.
   */
  createPoseLandmarker(variant: string): PoseLandmarker;
}
