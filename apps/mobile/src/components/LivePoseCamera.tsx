import { useCallback, useEffect, useMemo, useRef } from 'react';
import { Platform, StyleProp, ViewStyle } from 'react-native';
import {
  Camera,
  CommonResolutions,
  useFrameOutput,
  type CameraDevice,
  type Constraint,
  type TorchMode,
} from 'react-native-vision-camera';
import { createSynchronizable, scheduleOnRN, type Synchronizable } from 'react-native-worklets';
import type { PoseLandmark, PoseLandmarker } from '@physiomirror/pose-landmarker';
import { BLAZEPOSE_LANDMARK_COUNT } from '@physiomirror/exercise-engine';

import { LIVE_FRAME_INTERVAL_MS, type MediaPipeLiveSource } from '../pose/MediaPipeLiveSource';

/** Longest effective frame interval the adaptive throttle may reach. */
const MAX_FRAME_INTERVAL_MS = 200;

/**
 * Android's `detectPose` rotates the bitmap upright by
 * `imageInfo.rotationDegrees` BEFORE inference, so landmarks normalize to
 * the upright image's dims — a ±90° frame (`orientation` 'left'/'right')
 * means the effective width/height are the buffer's swapped. (Passing the
 * rotation through `ImageProcessingOptions` instead would NOT do this:
 * MediaPipe returns "unrotated and uncropped input image" coordinates —
 * https://github.com/google-ai-edge/mediapipe/blob/master/mediapipe/tasks/cc/vision/pose_landmarker/pose_landmarker_graph.cc.)
 * iOS builds `MPImage(sampleBuffer:)` with the default `.up` orientation —
 * no rotation — so landmarks normalize to the raw buffer dims.
 * Doc: https://developers.google.com/edge/api/mediapipe/swift/vision/Classes/MPImage
 */
const SWAP_FOR_LANDMARK_DIMS = Platform.OS === 'android';

/**
 * Mutable pipeline state captured by the frame-processor worklet. Worklets
 * copy captured objects into the frame-processor runtime once, and the
 * copy persists across invocations of the same registered callback — so
 * these fields survive between frames on that thread.
 */
interface FramePipelineState {
  /** Timestamp (ms) of the last frame that ran inference. */
  lastMs: number;
  /** Current effective interval — adapts to measured detectPose cost. */
  intervalMs: number;
  /** EWMA of detectPose duration in ms (0 = no samples yet). */
  detectAvgMs: number;
  /** A plugin error was already forwarded to onPluginError. */
  errorReported: boolean;
}

/**
 * Cross-runtime "a delivery is still queued on the RN thread" flag.
 *
 * `createSynchronizable` produces a cell that both the frame-processor
 * worklet and the RN thread can read/write atomically — unlike a plain
 * captured object, which the worklet would see as a private copy. If the
 * RN thread is backed up, the worklet drops new detections instead of
 * piling scheduleOnRN callbacks into the queue.
 */
function createPendingFlag(): Synchronizable<boolean> {
  try {
    return createSynchronizable<boolean>(false);
  } catch {
    // Non-worklet runtimes (jest, web): the frame processor never runs
    // there, so an inert stand-in is enough to keep rendering safe.
    const dummy = {
      getDirty: () => false,
      getBlocking: () => false,
      setBlocking: () => undefined,
      lock: () => undefined,
      unlock: () => undefined,
    };
    return dummy as unknown as Synchronizable<boolean>;
  }
}

export interface LivePoseCameraProps {
  /** The live source that receives detected landmarks. */
  source: MediaPipeLiveSource;
  /** Whether the camera stream (and frame processor) runs. */
  isActive: boolean;
  /** Resolved camera device (owned by the screen so controls can flip it). */
  device: CameraDevice | undefined;
  /** Declarative torch state — the screen disables it for front cameras. */
  torchMode?: TorchMode;
  /** Called when the Nitro plugin/model fails to initialize or at runtime. */
  onPluginError?: (error: unknown) => void;
  /** Called once when the landmarker exists (warm-up UI can clear). */
  onReady?: () => void;
  style?: StyleProp<ViewStyle>;
}

/**
 * VisionCamera preview wired to the BlazePose frame-processor plugin.
 *
 * Pipeline: `useFrameOutput` runs `onFrame` on a dedicated worklet
 * thread → `landmarker.detectPose` (Nitro hybrid call, synchronous,
 * native MediaPipe) → `scheduleOnRN` hops back to the RN thread →
 * `source.ingest` fans out {@linkcode PoseFrame}s.
 *
 * Performance notes (the camera must stay smooth on mid-range devices):
 * - the session is constrained to ≤30 fps and biased toward the frame
 *   output's VGA target, so preview + inference stay cheap;
 * - a worklet-side EWMA of `detectPose` duration adaptively stretches the
 *   effective frame interval (66 ms → up to 200 ms) when inference can't
 *   keep up, and relaxes back when it can;
 * - a cross-runtime pending flag prevents `scheduleOnRN` calls from
 *   queueing faster than the RN thread drains them.
 *
 * This is the only place pixels touch pose: `Frame` → landmarks inside
 * the native plugin, nothing leaves the device.
 */
export function LivePoseCamera({
  source,
  isActive,
  device,
  torchMode = 'off',
  onPluginError,
  onReady,
  style,
}: LivePoseCameraProps) {
  // Callbacks live in refs: callers pass inline arrows, and keying the
  // landmarker on them rebuilt the native MediaPipe graph on every parent
  // render (several times a second during coaching), resetting VIDEO-mode
  // tracking and the worklet throttle each time.
  const onPluginErrorRef = useRef(onPluginError);
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onPluginErrorRef.current = onPluginError;
    onReadyRef.current = onReady;
  }, [onPluginError, onReady]);

  // Create the native detector once per source. Failure (module not
  // linked / .task missing) is surfaced via onPluginError so the screen
  // can fall back to replay or show a message.
  const landmarker = useMemo<PoseLandmarker | null>(() => {
    try {
      return source.createLandmarker();
    } catch (error) {
      // onPluginError sets parent state — deferring out of render.
      setTimeout(() => onPluginErrorRef.current?.(error), 0);
      return null;
    }
  }, [source]);

  // Release the native landmarker eagerly on unmount/source swap — the GC
  // would eventually dispose the hybrid object anyway, but back-navigation
  // shouldn't wait on that.
  useEffect(() => {
    if (!landmarker) return;
    onReadyRef.current?.();
    return () => {
      try {
        landmarker.dispose();
      } catch {
        // already released — ignore
      }
    };
  }, [landmarker]);

  const throttle = useMemo<FramePipelineState>(
    () => ({ lastMs: 0, intervalMs: LIVE_FRAME_INTERVAL_MS, detectAvgMs: 0, errorReported: false }),
    [],
  );
  const pending = useMemo(() => createPendingFlag(), []);
  const ingest = source.ingest;

  // RN-side delivery: clears the pending flag, then fans out the frame.
  const deliver = useCallback(
    (
      landmarks: PoseLandmark[],
      timestampMs: number,
      imageSize: { width: number; height: number },
    ) => {
      try {
        pending.setBlocking(false);
      } catch {
        // inert fallback — ignore
      }
      ingest(landmarks, timestampMs, imageSize);
    },
    [pending, ingest],
  );
  const reportError = useCallback((error: unknown) => {
    onPluginErrorRef.current?.(error);
  }, []);

  const frameOutput = useFrameOutput({
    // RGB keeps the native ImageProxy→Bitmap path single-copy (the
    // Kotlin impl also has a YUV fallback). ~VGA is plenty for pose.
    // 4:3 matches the sensor, so the full width is kept: a 16:9 target
    // crops the sensor's short side, which in portrait is the body's
    // width (~49° → ~37° on the test device front lens). VisionCamera v5
    // `CommonResolutions.VGA_4_3` = 480×640.
    pixelFormat: 'rgb',
    targetResolution: CommonResolutions.VGA_4_3,
    onFrame(frame) {
      'worklet';
      try {
        // Date.now() gives a wall-clock ms timestamp that is identical
        // on both platforms (Frame.timestamp is ns on Android, seconds
        // on iOS) and monotonic enough for MediaPipe VIDEO mode.
        const now = Date.now();
        if (now - throttle.lastMs < throttle.intervalMs) return;
        if (landmarker == null) {
          throttle.lastMs = now;
          return;
        }

        // Skip this frame entirely when the RN thread hasn't drained the
        // previous delivery — keeps the scheduleOnRN queue depth ≤ 1.
        let busy = false;
        try {
          busy = pending.getBlocking() === true;
        } catch {
          busy = false;
        }
        if (busy) return;

        const started = Date.now();
        let landmarks: PoseLandmark[];
        try {
          landmarks = landmarker.detectPose(frame, now);
        } catch (error) {
          if (!throttle.errorReported) {
            throttle.errorReported = true;
            scheduleOnRN(reportError, error);
          }
          throttle.lastMs = started;
          return;
        }
        throttle.lastMs = started;

        // Adaptive inference interval: EWMA of detectPose cost. When the
        // detector can't keep up with the base interval, stretch toward
        // 2× the observed cost (capped); relax back when it drops.
        const elapsed = Date.now() - started;
        throttle.detectAvgMs =
          throttle.detectAvgMs === 0 ? elapsed : throttle.detectAvgMs * 0.7 + elapsed * 0.3;
        if (throttle.detectAvgMs > LIVE_FRAME_INTERVAL_MS) {
          throttle.intervalMs = Math.min(
            MAX_FRAME_INTERVAL_MS,
            Math.max(LIVE_FRAME_INTERVAL_MS, throttle.detectAvgMs * 2),
          );
        } else {
          throttle.intervalMs = LIVE_FRAME_INTERVAL_MS;
        }

        if (landmarks.length === BLAZEPOSE_LANDMARK_COUNT) {
          try {
            pending.setBlocking(true);
          } catch {
            // inert fallback — ignore
          }
          // The pixel size MediaPipe normalized these landmarks against —
          // the engine needs it to undo the x/width vs y/height anisotropy.
          // See SWAP_FOR_LANDMARK_DIMS for the platform difference.
          const swapped =
            SWAP_FOR_LANDMARK_DIMS &&
            (frame.orientation === 'left' || frame.orientation === 'right');
          const imageSize = swapped
            ? { width: frame.height, height: frame.width }
            : { width: frame.width, height: frame.height };
          scheduleOnRN(deliver, landmarks, now, imageSize);
        }
      } finally {
        frame.dispose();
      }
    },
  });

  // Session constraints: ≤30 fps and a resolution bias toward the frame
  // output's VGA target — keeps preview + inference cheap (≤720p class).
  const constraints = useMemo<Constraint[]>(
    () => [{ fps: 30 }, { resolutionBias: frameOutput }],
    [frameOutput],
  );

  if (device == null) {
    return null;
  }
  return (
    <Camera
      style={style}
      device={device}
      isActive={isActive}
      outputs={[frameOutput]}
      constraints={constraints}
      torchMode={torchMode}
    />
  );
}
