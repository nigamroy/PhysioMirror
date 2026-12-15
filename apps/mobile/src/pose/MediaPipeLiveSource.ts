import {
  createPoseLandmarker,
  type PoseLandmark,
  type PoseLandmarker,
  type PoseModelVariant,
} from '@physiomirror/pose-landmarker';
import type { PoseFrame, PoseLandmarks } from '@physiomirror/exercise-engine';

import type { PoseSource } from './PoseSource';
import { BLAZEPOSE_LANDMARK_COUNT } from '@physiomirror/exercise-engine';

/**
 * Target delivery rate for pose frames. 30 fps inference is possible on
 * flagships but wasteful for rep counting; ~15 fps halves the power draw
 * and still lands well inside the engine's 500 ms frame-gap budget.
 */
export const LIVE_FRAME_INTERVAL_MS = 66;

/**
 * Live BlazePose {@linkcode PoseSource}: consumes landmarks produced by
 * the `PoseLandmarker` Nitro plugin from the VisionCamera frame
 * processor and republishes them as {@linkcode PoseFrame}s.
 *
 * The camera + frame-processor wiring lives in
 * `src/components/LivePoseCamera.tsx` (React side). This class is the
 * sink: the worklet calls {@linkcode ingest} via `scheduleOnRN` and this
 * fans frames out to subscribers.
 */
export class MediaPipeLiveSource implements PoseSource {
  private readonly listeners = new Set<(frame: PoseFrame) => void>();
  private running = false;
  private donePromise: Promise<void> | null = null;
  private resolveDone: (() => void) | null = null;

  constructor(readonly modelVariant: PoseModelVariant = 'lite') {}

  /** Live capture only "ends" when stopped. */
  get done(): Promise<void> {
    this.donePromise ??= new Promise((resolve) => {
      this.resolveDone = resolve;
    });
    return this.donePromise;
  }

  /**
   * Instantiate the native landmarker. Call once on the JS thread; the
   * returned hybrid object is captured by the frame-processor worklet.
   *
   * Throws when the native module is not linked (jest, Expo Go) or the
   * `.task` model file is missing — callers should surface that as
   * "live tracking unavailable" and offer replay mode.
   */
  createLandmarker(): PoseLandmarker {
    return createPoseLandmarker(this.modelVariant);
  }

  start(): Promise<void> {
    this.running = true;
    return Promise.resolve();
  }

  stop(): Promise<void> {
    this.running = false;
    this.resolveDone?.();
    return Promise.resolve();
  }

  onFrame(callback: (frame: PoseFrame) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  /**
   * Entry point called from the frame-processor worklet through
   * `scheduleOnRN`. Malformed detections (anything but exactly 33
   * landmarks) are dropped here so the engine only sees valid frames.
   *
   * `imageSize` is the pixel size of the image MediaPipe normalized the
   * landmarks against (post-rotation on Android — see LivePoseCamera).
   * Without it the engine cannot undo the aspect-ratio distortion of
   * raw normalized coordinates.
   */
  ingest = (
    landmarks: PoseLandmark[],
    timestampMs: number,
    imageSize?: { width: number; height: number },
  ): void => {
    if (!this.running) return;
    if (landmarks.length !== BLAZEPOSE_LANDMARK_COUNT) return;
    const frame: PoseFrame = {
      landmarks: landmarks as PoseLandmarks,
      timestampMs,
      imageSize,
    };
    for (const cb of [...this.listeners]) {
      cb(frame);
    }
  };
}
