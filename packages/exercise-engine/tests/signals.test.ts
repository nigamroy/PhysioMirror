/**
 * Signal primitives (P0-T3). Every signal gets a value case built on a
 * synthetic frame fixture plus every `unavailable` branch — signals must
 * never emit NaN or a silent zero.
 */

import { describe, expect, it } from 'vitest';
import { signals } from '../src/index.js';
import type { CorrectedFrame } from '../src/geometry/frame.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE as B } from '../src/types.js';
import type { Landmark } from '../src/types.js';
import { corrected } from './helpers.js';

type Overrides = Readonly<Record<number, Landmark>>;

/** Unwrap a signal result or fail the test with its reason. */
function value(r: signals.SignalResult): number {
  if ('unavailable' in r) throw new Error(`unexpected unavailable: ${r.unavailable}`);
  return r.value;
}

/** Corrected frame with a visible 0.3-unit torso (shoulder→hip both sides). */
function frame(ts: number, overrides: Overrides = {}): CorrectedFrame {
  return corrected(
    makePoseFrame(ts, {
      [B.LEFT_SHOULDER]: makeLandmark(0.4, 0.2, 0, 1),
      [B.LEFT_HIP]: makeLandmark(0.4, 0.5, 0, 1),
      [B.RIGHT_SHOULDER]: makeLandmark(0.6, 0.2, 0, 1),
      [B.RIGHT_HIP]: makeLandmark(0.6, 0.5, 0, 1),
      ...overrides,
    }),
  );
}

/** Frame where the given indices are below the visibility gate. */
function gatedFrame(ts: number, indices: number[]): CorrectedFrame {
  const overrides: Record<number, Landmark> = {};
  for (const i of indices) {
    overrides[i] = makeLandmark(0.5, 0.5, 0, 0.1);
  }
  return frame(ts, overrides);
}

const constSignal =
  (v: number): signals.Signal =>
  () => ({ value: v });

/** Frame with a left knee (hip 23 → knee 25 → ankle 27) at `deg`. */
function kneeFrame(ts: number, deg: number): CorrectedFrame {
  const rad = Math.PI - deg * (Math.PI / 180);
  return frame(ts, {
    [B.LEFT_HIP]: makeLandmark(0.3, 0.5, 0, 1),
    [B.LEFT_KNEE]: makeLandmark(0.5, 0.5, 0, 1),
    [B.LEFT_ANKLE]: makeLandmark(0.5 + 0.2 * Math.cos(rad), 0.5 + 0.2 * Math.sin(rad), 0, 1),
  });
}

const KNEE = signals.jointAngle(B.LEFT_HIP, B.LEFT_KNEE, B.LEFT_ANKLE);

describe('signals.jointAngle', () => {
  it('returns the interior angle at the vertex', () => {
    expect(KNEE(kneeFrame(0, 90), [])).toEqual({ value: 90 });
    expect(value(KNEE(kneeFrame(0, 160), []))).toBeCloseTo(160);
  });

  it.each([
    ['a', [B.LEFT_HIP]],
    ['vertex', [B.LEFT_KNEE]],
    ['b', [B.LEFT_ANKLE]],
  ])('is unavailable when landmark %s fails the gate', (_name, indices) => {
    const r = KNEE(gatedFrame(0, indices), []);
    expect('unavailable' in r).toBe(true);
    if ('unavailable' in r) expect(r.unavailable).toMatch(/visibility/);
  });

  it('fails closed on an out-of-range landmark index', () => {
    const r = signals.jointAngle(999, B.LEFT_KNEE, B.LEFT_ANKLE)(frame(0), []);
    expect('unavailable' in r).toBe(true);
  });

  it('is unavailable on degenerate (coincident) geometry', () => {
    const f = frame(0, {
      [B.LEFT_HIP]: makeLandmark(0.5, 0.5, 0, 1),
      [B.LEFT_KNEE]: makeLandmark(0.5, 0.5, 0, 1),
      [B.LEFT_ANKLE]: makeLandmark(0.7, 0.7, 0, 1),
    });
    const r = KNEE(f, []);
    expect('unavailable' in r).toBe(true);
    if ('unavailable' in r) expect(r.unavailable).toMatch(/degenerate/);
  });
});

describe('signals.segmentToHorizontal / segmentToVertical', () => {
  const seg = (ts: number, a: [number, number], b: [number, number]): CorrectedFrame =>
    frame(ts, {
      [B.LEFT_WRIST]: makeLandmark(...a, 0, 1),
      [B.RIGHT_WRIST]: makeLandmark(...b, 0, 1),
    });
  const horiz = signals.segmentToHorizontal(B.LEFT_WRIST, B.RIGHT_WRIST);
  const vert = signals.segmentToVertical(B.LEFT_WRIST, B.RIGHT_WRIST);

  it('segmentToHorizontal is 0 for a level segment, signed by rise/fall', () => {
    expect(horiz(seg(0, [0.3, 0.5], [0.7, 0.5]), [])).toEqual({ value: 0 });
    // b lower than a (y down) → +45°
    expect(value(horiz(seg(0, [0.3, 0.4], [0.5, 0.6]), []))).toBeCloseTo(45);
    // b higher → −45°
    expect(value(horiz(seg(0, [0.3, 0.6], [0.5, 0.4]), []))).toBeCloseTo(-45);
  });

  it('segmentToVertical is 0 for a vertical segment, signed by lean', () => {
    expect(vert(seg(0, [0.4, 0.2], [0.4, 0.8]), [])).toEqual({ value: 0 });
    // b right of a → +45°
    expect(value(vert(seg(0, [0.4, 0.2], [0.6, 0.4]), []))).toBeCloseTo(45);
    // b left → −45°
    expect(value(vert(seg(0, [0.6, 0.2], [0.4, 0.4]), []))).toBeCloseTo(-45);
  });

  it('stays within ±90° on axis-aligned segments', () => {
    expect(value(vert(seg(0, [0.3, 0.5], [0.7, 0.5]), []))).toBeCloseTo(90);
    expect(value(vert(seg(0, [0.7, 0.5], [0.3, 0.5]), []))).toBeCloseTo(-90);
    expect(value(horiz(seg(0, [0.5, 0.2], [0.5, 0.8]), []))).toBeCloseTo(90);
  });

  it('is unavailable when an endpoint fails the gate', () => {
    expect('unavailable' in horiz(gatedFrame(0, [B.LEFT_WRIST]), [])).toBe(true);
    expect('unavailable' in horiz(gatedFrame(0, [B.RIGHT_WRIST]), [])).toBe(true);
    expect('unavailable' in vert(gatedFrame(0, [B.LEFT_WRIST]), [])).toBe(true);
    expect('unavailable' in vert(gatedFrame(0, [B.RIGHT_WRIST]), [])).toBe(true);
  });

  it('is unavailable on a zero-length segment', () => {
    const f = seg(0, [0.5, 0.5], [0.5, 0.5]);
    expect('unavailable' in horiz(f, [])).toBe(true);
    expect('unavailable' in vert(f, [])).toBe(true);
  });
});

describe('torso-normalized distance signals', () => {
  // Torso here is 0.3 corrected units (both sides).
  const pts = (ts: number, a: [number, number], b: [number, number]): CorrectedFrame =>
    frame(ts, {
      [B.LEFT_WRIST]: makeLandmark(...a, 0, 1),
      [B.RIGHT_WRIST]: makeLandmark(...b, 0, 1),
    });
  const dist = signals.normDistance(B.LEFT_WRIST, B.RIGHT_WRIST);
  const dx = signals.normDeltaX(B.LEFT_WRIST, B.RIGHT_WRIST);
  const dy = signals.normDeltaY(B.LEFT_WRIST, B.RIGHT_WRIST);

  it('normDistance divides by torso length', () => {
    const f = pts(0, [0.3, 0.6], [0.3, 0.9]); // 0.3 apart → 1.0 torso
    expect(value(dist(f, []))).toBeCloseTo(1);
  });

  it('normDeltaX is signed rightward in torso lengths', () => {
    expect(value(dx(pts(0, [0.3, 0.6], [0.45, 0.6]), []))).toBeCloseTo(0.5);
    expect(value(dx(pts(0, [0.45, 0.6], [0.3, 0.6]), []))).toBeCloseTo(-0.5);
  });

  it('normDeltaY is positive when b is HIGHER (smaller y)', () => {
    // b at y=0.3 vs a at y=0.6 → +0.3 corrected → +1 torso
    expect(value(dy(pts(0, [0.3, 0.6], [0.3, 0.3]), []))).toBeCloseTo(1);
    expect(value(dy(pts(0, [0.3, 0.3], [0.3, 0.6]), []))).toBeCloseTo(-1);
  });

  it('is unavailable when an endpoint fails the gate', () => {
    expect('unavailable' in dist(gatedFrame(0, [B.LEFT_WRIST]), [])).toBe(true);
    expect('unavailable' in dist(gatedFrame(0, [B.RIGHT_WRIST]), [])).toBe(true);
    expect('unavailable' in dx(gatedFrame(0, [B.LEFT_WRIST]), [])).toBe(true);
    expect('unavailable' in dx(gatedFrame(0, [B.RIGHT_WRIST]), [])).toBe(true);
    expect('unavailable' in dy(gatedFrame(0, [B.LEFT_WRIST]), [])).toBe(true);
    expect('unavailable' in dy(gatedFrame(0, [B.RIGHT_WRIST]), [])).toBe(true);
  });

  it('is unavailable when the torso cannot be measured', () => {
    const noTorso = gatedFrame(0, [B.LEFT_SHOULDER, B.LEFT_HIP, B.RIGHT_SHOULDER, B.RIGHT_HIP]);
    const r = dist(noTorso, []);
    expect('unavailable' in r).toBe(true);
    if ('unavailable' in r) expect(r.unavailable).toMatch(/torso/);
    expect('unavailable' in dx(noTorso, [])).toBe(true);
    expect('unavailable' in dy(noTorso, [])).toBe(true);
  });
});

describe('signals.sway', () => {
  const swaySig = signals.sway(B.NOSE, 500);

  it('returns positional std-dev in torso lengths over the window', () => {
    // Nose x: 0.4, 0.5, 0.6 → population std 0.08165 → /0.3 torso ≈ 0.272
    const history = [
      frame(0, { [B.NOSE]: makeLandmark(0.4, 0.3, 0, 1) }),
      frame(100, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) }),
    ];
    const now = frame(200, { [B.NOSE]: makeLandmark(0.6, 0.3, 0, 1) });
    expect(value(swaySig(now, history))).toBeCloseTo(0.08165 / 0.3, 3);
  });

  it('is ~0 for a still patient', () => {
    const history = [
      frame(0, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) }),
      frame(100, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) }),
    ];
    const now = frame(200, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) });
    expect(value(swaySig(now, history))).toBeCloseTo(0);
  });

  it('ignores history frames outside the window and gated landmarks', () => {
    const history = [
      // Outside the 500ms window — excluded.
      frame(0, { [B.NOSE]: makeLandmark(0.9, 0.3, 0, 1) }),
      // In window but the landmark is gated — skipped.
      frame(500, { [B.NOSE]: makeLandmark(0.9, 0.3, 0, 0.1) }),
      frame(600, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) }),
    ];
    const now = frame(700, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) });
    expect(value(swaySig(now, history))).toBeCloseTo(0);
  });

  it('is unavailable without enough visible samples', () => {
    const now = frame(200, { [B.NOSE]: makeLandmark(0.5, 0.3, 0, 1) });
    const r = swaySig(now, []);
    expect('unavailable' in r).toBe(true);
    if ('unavailable' in r) expect(r.unavailable).toMatch(/insufficient/);
  });

  it('is unavailable when the landmark is gated on the current frame', () => {
    const r = swaySig(gatedFrame(0, [B.NOSE]), [frame(0)]);
    expect('unavailable' in r).toBe(true);
  });

  it('is unavailable when the torso cannot be measured', () => {
    const noTorso = gatedFrame(0, [B.LEFT_SHOULDER, B.LEFT_HIP, B.RIGHT_SHOULDER, B.RIGHT_HIP]);
    expect('unavailable' in swaySig(noTorso, [])).toBe(true);
  });
});

describe('signals.speed', () => {
  const kneeSpeed = signals.speed(KNEE);

  it('returns |d/dt| of the wrapped signal in units per second', () => {
    // 90° → 150° over 100 ms = 600 °/s.
    const history = [kneeFrame(0, 90)];
    expect(value(kneeSpeed(kneeFrame(100, 150), history))).toBeCloseTo(600);
  });

  it('is ~0 for a static signal', () => {
    const history = [kneeFrame(0, 90), kneeFrame(33, 90), kneeFrame(66, 90)];
    expect(value(kneeSpeed(kneeFrame(100, 90), history))).toBeCloseTo(0);
  });

  it('skips history frames outside the window, out-of-order, or gated', () => {
    const history = [
      kneeFrame(-1000, 45), // too old for the window — excluded
      kneeFrame(200, 80), // out-of-order (>= now) — excluded
      gatedFrame(75, [B.LEFT_KNEE]), // landmark gated — excluded
      kneeFrame(50, 90), // in window
    ];
    // Only the 50ms sample pairs with now → |120-90|/50ms = 600 °/s.
    expect(value(kneeSpeed(kneeFrame(100, 120), history))).toBeCloseTo(600);
  });

  it('is unavailable with fewer than two usable samples', () => {
    const r = kneeSpeed(kneeFrame(0, 90), []);
    expect('unavailable' in r).toBe(true);
    if ('unavailable' in r) expect(r.unavailable).toMatch(/insufficient/);
  });

  it('is unavailable when the wrapped signal is unavailable now', () => {
    const r = kneeSpeed(gatedFrame(100, [B.LEFT_KNEE]), [kneeFrame(0, 90)]);
    expect('unavailable' in r).toBe(true);
  });

  it('skips zero-dt sample pairs', () => {
    const history = [kneeFrame(0, 90), kneeFrame(0, 95)]; // same timestamp
    // Only the (0 → 100) pair counts: |120-95|/0.1s = 250.
    expect(value(kneeSpeed(kneeFrame(100, 120), history))).toBeCloseTo(250);
  });

  it('is unavailable when the wrapped signal produces non-finite values', () => {
    const infSpeed = signals.speed(constSignal(Infinity));
    const r = infSpeed(frame(100), [frame(0)]);
    expect('unavailable' in r).toBe(true);
  });
});

describe('signals.symmetryDiff / affine / ratio', () => {
  const sidedKnee: signals.SidedSignal = (side) =>
    side === 'left'
      ? signals.jointAngle(B.LEFT_HIP, B.LEFT_KNEE, B.LEFT_ANKLE)
      : signals.jointAngle(B.RIGHT_HIP, B.RIGHT_KNEE, B.RIGHT_ANKLE);

  const BENT: Overrides = {
    // Left knee: hip(0.3,0.5) knee(0.5,0.5) ankle(0.5,0.7) → 90°
    [B.LEFT_HIP]: makeLandmark(0.3, 0.5, 0, 1),
    [B.LEFT_KNEE]: makeLandmark(0.5, 0.5, 0, 1),
    [B.LEFT_ANKLE]: makeLandmark(0.5, 0.7, 0, 1),
    // Right knee: hip(0.7,0.3) knee(0.7,0.5) ankle(0.7,0.7) → 180°
    [B.RIGHT_HIP]: makeLandmark(0.7, 0.3, 0, 1),
    [B.RIGHT_KNEE]: makeLandmark(0.7, 0.5, 0, 1),
    [B.RIGHT_ANKLE]: makeLandmark(0.7, 0.7, 0, 1),
  };
  const bentFrame = (ts: number): CorrectedFrame => frame(ts, BENT);
  /** bentFrame with landmark `idx` pushed below the visibility gate. */
  const bentGated = (idx: number): CorrectedFrame =>
    frame(0, { ...BENT, [idx]: makeLandmark(0.5, 0.5, 0, 0.1) });

  it('symmetryDiff returns left minus right', () => {
    expect(value(signals.symmetryDiff(sidedKnee)(bentFrame(0), []))).toBeCloseTo(90 - 180);
  });

  it('symmetryDiff propagates unavailable from either side', () => {
    const sym = signals.symmetryDiff(sidedKnee);
    const leftGated = sym(bentGated(B.LEFT_KNEE), []);
    const rightGated = sym(bentGated(B.RIGHT_KNEE), []);
    expect('unavailable' in leftGated).toBe(true);
    expect('unavailable' in rightGated).toBe(true);
    // Distinguish which side's return fired — the reason names the index.
    if ('unavailable' in leftGated) expect(leftGated.unavailable).toMatch(`${B.LEFT_KNEE}`);
    if ('unavailable' in rightGated) expect(rightGated.unavailable).toMatch(`${B.RIGHT_KNEE}`);
  });

  it('symmetryDiff is unavailable on non-finite inputs', () => {
    const inf: signals.SidedSignal = () => constSignal(Infinity);
    expect('unavailable' in signals.symmetryDiff(inf)(frame(0), [])).toBe(true);
  });

  it('affine applies scale and offset', () => {
    expect(signals.affine(constSignal(90), 0.5, -10)(frame(0), [])).toEqual({ value: 35 });
  });

  it('affine propagates unavailable and rejects non-finite results', () => {
    expect('unavailable' in signals.affine(KNEE, 1, 0)(gatedFrame(0, [B.LEFT_KNEE]), [])).toBe(
      true,
    );
    expect('unavailable' in signals.affine(constSignal(5), Infinity, 0)(frame(0), [])).toBe(true);
  });

  it('ratio divides numerator by denominator', () => {
    expect(signals.ratio(constSignal(6), constSignal(3))(frame(0), [])).toEqual({ value: 2 });
  });

  it('ratio is unavailable on zero denominator, gated inputs, or non-finite results', () => {
    expect('unavailable' in signals.ratio(constSignal(6), constSignal(0))(frame(0), [])).toBe(true);
    const gated = gatedFrame(0, [B.LEFT_KNEE]);
    expect('unavailable' in signals.ratio(KNEE, constSignal(1))(gated, [])).toBe(true);
    expect('unavailable' in signals.ratio(constSignal(1), KNEE)(gated, [])).toBe(true);
    expect(
      'unavailable' in signals.ratio(constSignal(Infinity), constSignal(1))(frame(0), []),
    ).toBe(true);
  });
});

describe('signals.isUnavailable', () => {
  it('narrows the result union', () => {
    expect(signals.isUnavailable({ value: 1 })).toBe(false);
    expect(signals.isUnavailable({ unavailable: 'x' })).toBe(true);
  });
});
