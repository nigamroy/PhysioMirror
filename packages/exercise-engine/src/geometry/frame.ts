/**
 * Aspect-ratio correction for normalized pose landmarks (P0-T1).
 *
 * MediaPipe normalizes `x` by the image width and `y` by the image height,
 * so raw normalized coordinates are anisotropic: one unit of x covers more
 * pixels than one unit of y on any non-square frame. Angles computed on raw
 * coordinates are therefore wrong — a true 90° joint on a 16:9 frame reads
 * up to ~121° depending on limb orientation (e.g. ~104° for a typical
 * near-vertical/near-horizontal pair).
 *
 * {@link correctAspect} rescales x by `width / height`, putting both axes in
 * "image-height units" where Euclidean geometry is valid again. The result
 * is a {@link CorrectedLandmark} / {@link CorrectedFrame} — branded types
 * that raw {@link Landmark}/{@link PoseFrame} are NOT assignable to, so
 * feeding uncorrected coordinates to the engine fails to compile.
 */

import type { Landmark, PoseFrame, PoseLandmarks } from '../types.js';

declare const CORRECTED: unique symbol;

/**
 * Geometry of the image a frame's landmarks were normalized from.
 * `aspect` is `width / height`, precomputed for {@link correctAspect}.
 */
export interface FrameGeometry {
  /** Image width in pixels (in the orientation the detector consumed). */
  width: number;
  /** Image height in pixels (in the orientation the detector consumed). */
  height: number;
  /** width / height — the x-axis scale factor that undoes anisotropy. */
  aspect: number;
}

/**
 * A landmark in aspect-corrected ("isotropic normalized") space.
 * Produced only by {@link correctAspect} / {@link correctFrame}.
 */
export interface CorrectedLandmark extends Landmark {
  /** Compile-time brand — raw landmarks are not assignable here. */
  readonly [CORRECTED]: true;
}

/**
 * The 33 BlazePose landmarks after aspect correction. A homomorphic map
 * over {@link PoseLandmarks} — preserves the fixed 33-length tuple shape.
 */
export type CorrectedLandmarks = {
  [K in keyof PoseLandmarks]: PoseLandmarks[K] extends Landmark
    ? CorrectedLandmark
    : PoseLandmarks[K];
};

/**
 * A {@link PoseFrame} whose landmarks are aspect-corrected. All engine
 * entry points (rules, rep machine, positioning, signals) consume this —
 * a raw {@link PoseFrame} does not compile where one is expected.
 */
export interface CorrectedFrame extends PoseFrame {
  landmarks: CorrectedLandmarks;
  /** The geometry that was applied by {@link correctFrame}. */
  frameGeometry: FrameGeometry;
}

/**
 * Square-pixel geometry: aspect 1, i.e. correction is the identity. Correct
 * for synthetic fixtures authored directly in isotropic normalized space.
 */
export const SQUARE_FRAME_GEOMETRY: FrameGeometry = { width: 1, height: 1, aspect: 1 };

/** Build a {@link FrameGeometry} from pixel dimensions. */
export function frameGeometry(width: number, height: number): FrameGeometry {
  if (!(width > 0) || !(height > 0) || !Number.isFinite(width) || !Number.isFinite(height)) {
    throw new RangeError(
      `frameGeometry requires positive finite dimensions, got ${width}x${height}`,
    );
  }
  return { width, height, aspect: width / height };
}

/**
 * Geometry for `frame`: the source-stamped {@link PoseFrame.imageSize} when
 * present, else `fallback`, else {@link SQUARE_FRAME_GEOMETRY}.
 */
export function resolveFrameGeometry(
  frame: PoseFrame,
  fallback: FrameGeometry = SQUARE_FRAME_GEOMETRY,
): FrameGeometry {
  const size = frame.imageSize;
  return size === undefined ? fallback : frameGeometry(size.width, size.height);
}

/**
 * Rescale one landmark into aspect-corrected space: `x *= aspect`,
 * y/z/visibility unchanged. This is a pure rescale — no smoothing.
 */
export function correctAspect(lm: Landmark, geo: FrameGeometry): CorrectedLandmark {
  return {
    x: lm.x * geo.aspect,
    y: lm.y,
    z: lm.z,
    visibility: lm.visibility,
  } as CorrectedLandmark;
}

/** Aspect-correct every landmark in `frame`. Returns a new frame. */
export function correctFrame(frame: PoseFrame, geo: FrameGeometry): CorrectedFrame {
  const landmarks = frame.landmarks.map((lm) =>
    correctAspect(lm, geo),
  ) as unknown as CorrectedLandmarks;
  return { ...frame, landmarks, frameGeometry: geo };
}
