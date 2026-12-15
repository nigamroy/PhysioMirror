/**
 * Pure 2D geometry helpers used by the rules engine.
 *
 * All functions operate on normalized image coordinates (x right, y down).
 * Segment-angle helpers return *line* angles (unsigned, axis-aligned), which
 * is what posture checks such as "trunk within 15° of vertical" need.
 *
 * Raw normalized coordinates are anisotropic — x is compressed by the image
 * aspect ratio — so callers must pass landmarks through `correctAspect` /
 * `correctFrame` (see `./frame.js`) before any angle math here.
 */

export * from './frame.js';
export * from './torso.js';

/** Minimal 2D point. {@link Landmark} is structurally compatible. */
export interface Vec2 {
  x: number;
  y: number;
}

const RAD_TO_DEG = 180 / Math.PI;

/**
 * Interior angle at `vertex` formed by segments vertex→a and vertex→b,
 * in degrees, range [0, 180].
 *
 * - 0   = both segments point the same way (fully folded joint)
 * - 90  = right angle
 * - 180 = straight line (fully extended joint)
 *
 * Returns NaN if `a` or `b` coincides with `vertex` (degenerate segment).
 */
export function jointAngle(a: Vec2, vertex: Vec2, b: Vec2): number {
  const v1x = a.x - vertex.x;
  const v1y = a.y - vertex.y;
  const v2x = b.x - vertex.x;
  const v2y = b.y - vertex.y;

  if ((v1x === 0 && v1y === 0) || (v2x === 0 && v2y === 0)) {
    return NaN;
  }

  const dot = v1x * v2x + v1y * v2y;
  const cross = v1x * v2y - v1y * v2x;
  return Math.atan2(Math.abs(cross), dot) * RAD_TO_DEG;
}

/**
 * Unsigned angle between segment a→b and the vertical axis, in degrees.
 * Range [0, 90]: 0 = perfectly vertical, 90 = perfectly horizontal.
 * Returns NaN for a zero-length segment.
 */
export function segmentAngleVertical(a: Vec2, b: Vec2): number {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  if (dx === 0 && dy === 0) {
    return NaN;
  }
  return Math.atan2(dx, dy) * RAD_TO_DEG;
}

/**
 * Unsigned angle between segment a→b and the horizontal axis, in degrees.
 * Range [0, 90]: 0 = perfectly horizontal, 90 = perfectly vertical.
 * Returns NaN for a zero-length segment.
 */
export function segmentAngleHorizontal(a: Vec2, b: Vec2): number {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  if (dx === 0 && dy === 0) {
    return NaN;
  }
  return Math.atan2(dy, dx) * RAD_TO_DEG;
}
