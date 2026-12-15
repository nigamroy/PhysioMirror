/**
 * Stick-figure replay math (Sanchalan P6-T3).
 *
 * Landmark → SVG projection for recorded session payloads. Bone pairs are
 * ported 1:1 from the mobile overlay
 * (apps/mobile/src/components/PoseOverlay.tsx — BlazePose 33-landmark
 * indices). Pure functions — unit-tested without a DOM.
 */
import type { RecordingFrame, RecordingLandmark } from './types';

/** BlazePose skeleton connections (landmark index pairs). Keep in sync
 * with `BONES` in apps/mobile/src/components/PoseOverlay.tsx. */
export const POSE_BONES: readonly (readonly [number, number])[] = [
  // face
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 7],
  [0, 4],
  [4, 5],
  [5, 6],
  [6, 8],
  [9, 10],
  // shoulders + arms
  [11, 12],
  [11, 13],
  [13, 15],
  [15, 17],
  [15, 19],
  [15, 21],
  [17, 19],
  [12, 14],
  [14, 16],
  [16, 18],
  [16, 20],
  [16, 22],
  [18, 20],
  // torso
  [11, 23],
  [12, 24],
  [23, 24],
  // legs
  [23, 25],
  [25, 27],
  [27, 29],
  [29, 31],
  [27, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [30, 32],
  [28, 32],
];

/** MediaPipe BlazePose landmark count. */
export const LANDMARK_COUNT = 33;

/** Landmarks below this visibility are not drawn (same floor as mobile). */
export const MIN_VISIBILITY = 0.5;

/**
 * Aspect ratio of the image a frame's landmarks were normalized against
 * (`imageSize.width / imageSize.height`). Raw normalized x is compressed
 * on non-square frames — drawing x directly squashes the figure. Returns
 * 1 when the frame carries no image size (fixture/square space).
 */
export function frameAspect(frame: Pick<RecordingFrame, 'imageSize'> | undefined): number {
  const size = frame?.imageSize;
  if (
    size !== undefined &&
    typeof size.width === 'number' &&
    typeof size.height === 'number' &&
    size.width > 0 &&
    size.height > 0
  ) {
    return size.width / size.height;
  }
  return 1;
}

/**
 * Aspect for a whole recording — the first frame carrying `imageSize`
 * wins (capture size is constant within a recording). Square when absent.
 */
export function recordingAspect(frames: readonly Pick<RecordingFrame, 'imageSize'>[]): number {
  for (const frame of frames) {
    const size = frame.imageSize;
    if (
      size !== undefined &&
      typeof size.width === 'number' &&
      typeof size.height === 'number' &&
      size.width > 0 &&
      size.height > 0
    ) {
      return size.width / size.height;
    }
  }
  return 1;
}

/**
 * Project one landmark into aspect-corrected drawing space: x is scaled by
 * the image aspect so proportions match the real camera image. Output is
 * `[0, aspect] × [0, 1]` — pair with an SVG `viewBox="0 0 {aspect} 1"`.
 */
export function projectLandmark(
  landmark: Pick<RecordingLandmark, 'x' | 'y'>,
  aspect: number,
): { x: number; y: number } {
  return { x: landmark.x * aspect, y: landmark.y };
}

export function isVisible(landmark: Pick<RecordingLandmark, 'visibility'>): boolean {
  return landmark.visibility >= MIN_VISIBILITY;
}

/** Frame-index range covering one rep (inclusive both ends). */
export interface RepRange {
  repIndex: number;
  startIndex: number;
  endIndex: number;
}

/**
 * Normalize a raw `rep_ranges` row. Stored rows use the upload aliases
 * `{repIndex, startIndex, endIndex}` (RepRangeIn); the read contract may
 * rename them to `startFrame`/`endFrame` — accept both.
 */
export function normalizeRepRange(raw: unknown): RepRange | null {
  if (raw === null || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const repIndex = r.repIndex ?? r.rep_index;
  const start = r.startIndex ?? r.startFrame ?? r.start_index;
  const end = r.endIndex ?? r.endFrame ?? r.end_index;
  if (
    typeof repIndex !== 'number' ||
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    !Number.isFinite(repIndex) ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start > end
  ) {
    return null;
  }
  return { repIndex, startIndex: start, endIndex: end };
}

export function normalizeRepRanges(raw: readonly unknown[] | undefined): RepRange[] {
  return (raw ?? [])
    .map(normalizeRepRange)
    .filter((r): r is RepRange => r !== null)
    .sort((a, b) => a.startIndex - b.startIndex);
}

/** Rep index covering `frameIndex`, or null when outside all ranges. */
export function repIndexAtFrame(ranges: readonly RepRange[], frameIndex: number): number | null {
  for (const range of ranges) {
    if (frameIndex >= range.startIndex && frameIndex <= range.endIndex) {
      return range.repIndex;
    }
  }
  return null;
}
