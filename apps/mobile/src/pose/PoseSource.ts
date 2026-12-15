import type { PoseFrame } from '@physiomirror/exercise-engine';

/**
 * Abstraction over where pose frames come from: live on-device BlazePose
 * inference via a VisionCamera v5 frame processor, or a recorded fixture
 * replay for tests and demos.
 *
 * Contract only — concrete implementations arrive in Phase 4 together with
 * the custom frame-processor plugin and the bundled `.task` model files.
 */
export interface PoseSource {
  /** Begin producing frames. Resolves when the source is ready. */
  start(): Promise<void>;
  /** Stop producing frames and release camera/model resources. */
  stop(): Promise<void>;
  /**
   * Subscribe to frames. Returns an unsubscribe function.
   * Frames arrive in capture order with monotonically increasing timestamps.
   */
  onFrame(cb: (frame: PoseFrame) => void): () => void;
  /**
   * Resolves when the source ends on its own (e.g. a finite replay
   * reaches the last frame) or after {@linkcode stop} is called.
   * Live sources generally only resolve via stop().
   */
  readonly done: Promise<void>;
}
