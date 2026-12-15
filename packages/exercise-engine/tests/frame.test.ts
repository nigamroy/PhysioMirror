/**
 * Aspect-ratio correction (P0-T1).
 *
 * The headline test documents the real bug this module exists for:
 * MediaPipe normalizes x by image width and y by image height, so on a
 * 16:9 frame raw normalized coordinates are anisotropic and angles are
 * wrong. A synthetic right angle measured on RAW coordinates reads ≈104°
 * (the exact error depends on limb orientation — the arms below sit at
 * −12° and +78° in pixel space, representative of a squat knee); after
 * `correctFrame` the same landmarks measure 90.0°.
 */

import { describe, expect, it } from 'vitest';
import { jointAngle } from '../src/geometry/index.js';
import {
  correctAspect,
  correctFrame,
  frameGeometry,
  resolveFrameGeometry,
  SQUARE_FRAME_GEOMETRY,
  type CorrectedFrame,
} from '../src/geometry/frame.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import type { PoseFrame } from '../src/types.js';
import { BLAZEPOSE } from '../src/types.js';

const DEG = Math.PI / 180;

/** 16:9 frame geometry, as a VGA-class camera would report. */
const WIDE = frameGeometry(1600, 900);

describe('frameGeometry', () => {
  it('computes aspect = width/height', () => {
    expect(WIDE.aspect).toBeCloseTo(16 / 9);
    expect(SQUARE_FRAME_GEOMETRY.aspect).toBe(1);
  });

  it('rejects non-positive or non-finite dimensions', () => {
    expect(() => frameGeometry(0, 900)).toThrow(RangeError);
    expect(() => frameGeometry(1600, -1)).toThrow(RangeError);
    expect(() => frameGeometry(NaN, 900)).toThrow(RangeError);
  });
});

describe('correctAspect', () => {
  it('scales x by aspect and leaves y/z/visibility untouched', () => {
    const out = correctAspect(makeLandmark(0.5, 0.25, -0.1, 0.9), WIDE);
    expect(out.x).toBeCloseTo(0.5 * (16 / 9));
    expect(out.y).toBe(0.25);
    expect(out.z).toBe(-0.1);
    expect(out.visibility).toBe(0.9);
  });

  it('is the identity on square frames', () => {
    const lm = makeLandmark(0.3, 0.7, 0.05, 0.8);
    const out = correctAspect(lm, SQUARE_FRAME_GEOMETRY);
    expect(out).toMatchObject({ x: 0.3, y: 0.7, z: 0.05, visibility: 0.8 });
  });
});

describe('correctFrame', () => {
  it('returns a CorrectedFrame carrying the applied geometry', () => {
    const raw = makePoseFrame(123, { [BLAZEPOSE.NOSE]: makeLandmark(0.9, 0.1, 0, 1) });
    const out = correctFrame(raw, WIDE);
    expect(out.timestampMs).toBe(123);
    expect(out.frameGeometry).toBe(WIDE);
    expect(out.landmarks[BLAZEPOSE.NOSE].x).toBeCloseTo(0.9 * (16 / 9));
    expect(out.landmarks).toHaveLength(33);
  });

  it('produces a type raw frames are not assignable to', () => {
    // Compile-time guarantee: the brand keeps uncorrected frames out of
    // the engine. tsc must reject this assignment.
    const raw: PoseFrame = makePoseFrame(0);
    // @ts-expect-error — raw PoseFrame is not a CorrectedFrame
    const bad: CorrectedFrame = raw;
    void bad;
    // The reverse direction is fine: corrected frames are valid PoseFrames.
    const ok: PoseFrame = correctFrame(raw, WIDE);
    void ok;
  });
});

describe('resolveFrameGeometry', () => {
  it('prefers the frame-stamped imageSize', () => {
    const frame = makePoseFrame(0);
    frame.imageSize = { width: 1280, height: 720 };
    expect(resolveFrameGeometry(frame).aspect).toBeCloseTo(16 / 9);
  });

  it('falls back to the supplied geometry, then square', () => {
    const frame = makePoseFrame(0);
    expect(resolveFrameGeometry(frame, WIDE).aspect).toBeCloseTo(16 / 9);
    expect(resolveFrameGeometry(frame)).toBe(SQUARE_FRAME_GEOMETRY);
  });
});

describe('aspect correction fixes the measured angle (the P0-T1 bug)', () => {
  /**
   * A TRUE right angle on a 1600×900 frame: vertex at centre, arms of
   * 200 px pointing at −12° and +78° from +x (perpendicular in pixel
   * space). Raw normalized coordinates squash x by 16/9, so the measured
   * angle comes out ≈104° — the distortion every pre-fix threshold was
   * tuned against.
   */
  const ARM_PX = 200;
  const A1 = -12 * DEG;
  const A2 = 78 * DEG; // A1 + 90°

  function pixel(px: number, py: number) {
    return makeLandmark(px / 1600, py / 900, 0, 1);
  }

  const raw = makePoseFrame(0, {
    [BLAZEPOSE.LEFT_HIP]: pixel(800 + ARM_PX * Math.cos(A1), 450 + ARM_PX * Math.sin(A1)),
    [BLAZEPOSE.LEFT_KNEE]: pixel(800, 450),
    [BLAZEPOSE.LEFT_ANKLE]: pixel(800 + ARM_PX * Math.cos(A2), 450 + ARM_PX * Math.sin(A2)),
  });

  it('measures ≈104° on raw normalized coordinates (the bug)', () => {
    const a = raw.landmarks[BLAZEPOSE.LEFT_HIP];
    const v = raw.landmarks[BLAZEPOSE.LEFT_KNEE];
    const b = raw.landmarks[BLAZEPOSE.LEFT_ANKLE];
    const measured = jointAngle(a, v, b);
    // 103.9° for this orientation — clearly not the true 90°.
    expect(measured).toBeGreaterThan(103);
    expect(measured).toBeLessThan(105);
  });

  it('measures 90.0° ± 0.1 after aspect correction', () => {
    const corrected = correctFrame(raw, WIDE);
    const measured = jointAngle(
      corrected.landmarks[BLAZEPOSE.LEFT_HIP],
      corrected.landmarks[BLAZEPOSE.LEFT_KNEE],
      corrected.landmarks[BLAZEPOSE.LEFT_ANKLE],
    );
    expect(Math.abs(measured - 90)).toBeLessThanOrEqual(0.1);
  });

  it('leaves axis-aligned right angles alone (sanity: correction is honest)', () => {
    const axisAligned = makePoseFrame(0, {
      [BLAZEPOSE.LEFT_HIP]: pixel(800 + ARM_PX, 450),
      [BLAZEPOSE.LEFT_KNEE]: pixel(800, 450),
      [BLAZEPOSE.LEFT_ANKLE]: pixel(800, 450 + ARM_PX),
    });
    const corrected = correctFrame(axisAligned, WIDE);
    expect(
      jointAngle(
        corrected.landmarks[BLAZEPOSE.LEFT_HIP],
        corrected.landmarks[BLAZEPOSE.LEFT_KNEE],
        corrected.landmarks[BLAZEPOSE.LEFT_ANKLE],
      ),
    ).toBeCloseTo(90);
  });
});
