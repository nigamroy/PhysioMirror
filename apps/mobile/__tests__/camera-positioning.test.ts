import { describe, expect, test } from '@jest/globals';
import { BLAZEPOSE_LANDMARK_COUNT, type PoseLandmarks } from '@physiomirror/exercise-engine';

import { derivePositioningHint } from '../src/components/camera/PositioningGuide';
import { angleArcTone } from '../src/components/PoseOverlay';

/** Build 33 landmarks at the given position/visibility. */
function makeLandmarks(
  points: Partial<Record<number, { x: number; y: number }>> = {},
  visibility = 0.95,
): PoseLandmarks {
  const arr = Array.from({ length: BLAZEPOSE_LANDMARK_COUNT }, (_, i) => ({
    x: points[i]?.x ?? 0.5,
    y: points[i]?.y ?? 0.5,
    z: 0,
    visibility,
  }));
  return arr as PoseLandmarks;
}

/** A roughly full-body spread centred in the frame. */
function centeredBody(): PoseLandmarks {
  const pts: Partial<Record<number, { x: number; y: number }>> = {};
  for (let i = 0; i < BLAZEPOSE_LANDMARK_COUNT; i += 1) {
    // Spread from y=0.15 (head) to y=0.85 (feet), slight x variation.
    pts[i] = { x: 0.4 + (i % 5) * 0.05, y: 0.15 + (i / 33) * 0.7 };
  }
  return makeLandmarks(pts);
}

describe('derivePositioningHint', () => {
  test('no landmarks → show full body', () => {
    expect(derivePositioningHint(null)).toBe('positioning.show_full_body');
  });

  test('too few visible landmarks → show full body', () => {
    const lm = makeLandmarks({}, 0.1); // all below the 0.5 visibility gate
    expect(derivePositioningHint(lm)).toBe('positioning.show_full_body');
  });

  test('centred full body → no hint', () => {
    expect(derivePositioningHint(centeredBody())).toBeNull();
  });

  test('body bounds hugging a frame edge → step back', () => {
    const pts: Partial<Record<number, { x: number; y: number }>> = {};
    for (let i = 0; i < BLAZEPOSE_LANDMARK_COUNT; i += 1) {
      pts[i] = { x: 0.02 + (i % 5) * 0.1, y: 0.2 + (i / 33) * 0.7 }; // minX hits the edge
    }
    expect(derivePositioningHint(makeLandmarks(pts))).toBe('camera.step_back');
  });

  test('tiny body span → step closer', () => {
    const pts: Partial<Record<number, { x: number; y: number }>> = {};
    for (let i = 0; i < BLAZEPOSE_LANDMARK_COUNT; i += 1) {
      pts[i] = { x: 0.45 + (i % 5) * 0.02, y: 0.4 + (i / 33) * 0.15 }; // span < 0.4
    }
    expect(derivePositioningHint(makeLandmarks(pts))).toBe('camera.step_closer');
  });

  test('body shifted left → move right', () => {
    const pts: Partial<Record<number, { x: number; y: number }>> = {};
    for (let i = 0; i < BLAZEPOSE_LANDMARK_COUNT; i += 1) {
      pts[i] = { x: 0.15 + (i % 5) * 0.04, y: 0.15 + (i / 33) * 0.7 }; // centre ~0.23
    }
    expect(derivePositioningHint(makeLandmarks(pts))).toBe('camera.move_right');
  });

  test('body shifted right → move left', () => {
    const pts: Partial<Record<number, { x: number; y: number }>> = {};
    for (let i = 0; i < BLAZEPOSE_LANDMARK_COUNT; i += 1) {
      pts[i] = { x: 0.68 + (i % 5) * 0.04, y: 0.15 + (i / 33) * 0.7 }; // centre ~0.76
    }
    expect(derivePositioningHint(makeLandmarks(pts))).toBe('camera.move_left');
  });
});

describe('angleArcTone', () => {
  const limits = { minDeg: 80, maxDeg: 175 };

  test('green inside the limits, away from edges', () => {
    expect(angleArcTone(120, limits, 'ok')).toBe('ok');
  });

  test('amber within 10° of a limit', () => {
    expect(angleArcTone(86, limits, 'ok')).toBe('warn');
    expect(angleArcTone(170, limits, 'ok')).toBe('warn');
  });

  test('red beyond a limit', () => {
    expect(angleArcTone(70, limits, 'ok')).toBe('violation');
    expect(angleArcTone(180, limits, 'ok')).toBe('violation');
  });

  test('joint status escalates the tone', () => {
    expect(angleArcTone(120, limits, 'safety')).toBe('violation');
    expect(angleArcTone(120, limits, 'form')).toBe('warn');
  });

  test('no limits → green unless a status overrides', () => {
    expect(angleArcTone(45, undefined, 'ok')).toBe('ok');
    expect(angleArcTone(45, undefined, 'form')).toBe('warn');
  });
});
