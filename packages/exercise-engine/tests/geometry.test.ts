import { describe, expect, it } from 'vitest';
import { jointAngle, segmentAngleHorizontal, segmentAngleVertical } from '../src/geometry/index.js';

describe('jointAngle', () => {
  it('returns 90° for a right angle at the vertex', () => {
    expect(jointAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(90);
  });

  it('returns 180° for a straight line through the vertex', () => {
    expect(jointAngle({ x: -1, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(180);
  });

  it('returns 0° when both segments point the same direction', () => {
    expect(jointAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 })).toBeCloseTo(0);
  });

  it('handles arbitrary angles (120°)', () => {
    const b = { x: Math.cos((120 * Math.PI) / 180), y: Math.sin((120 * Math.PI) / 180) };
    expect(jointAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, b)).toBeCloseTo(120);
  });

  it('is symmetric in a and b', () => {
    const a = { x: 1, y: 0 };
    const b = { x: 0, y: -1 };
    const v = { x: 0.5, y: 0.5 };
    expect(jointAngle(a, v, b)).toBeCloseTo(jointAngle(b, v, a));
  });

  it('models a real knee: extended ≈180°, flexed ≈90°', () => {
    const hip = { x: 0, y: 0 };
    const knee = { x: 0, y: 1 };
    const ankleExtended = { x: 0, y: 2 };
    const ankleFlexed = { x: 1, y: 1 };
    expect(jointAngle(hip, knee, ankleExtended)).toBeCloseTo(180);
    expect(jointAngle(hip, knee, ankleFlexed)).toBeCloseTo(90);
  });

  it('returns NaN when a point coincides with the vertex', () => {
    expect(jointAngle({ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeNaN();
    expect(jointAngle({ x: 1, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeNaN();
  });
});

describe('segmentAngleVertical', () => {
  it('returns 0° for a vertical segment', () => {
    expect(segmentAngleVertical({ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.9 })).toBeCloseTo(0);
  });

  it('returns 90° for a horizontal segment', () => {
    expect(segmentAngleVertical({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 })).toBeCloseTo(90);
  });

  it('returns 45° for a diagonal segment regardless of direction', () => {
    expect(segmentAngleVertical({ x: 0, y: 0 }, { x: 1, y: 1 })).toBeCloseTo(45);
    expect(segmentAngleVertical({ x: 1, y: 1 }, { x: 0, y: 0 })).toBeCloseTo(45);
  });

  it('returns NaN for a zero-length segment', () => {
    expect(segmentAngleVertical({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 })).toBeNaN();
  });
});

describe('segmentAngleHorizontal', () => {
  it('returns 0° for a horizontal segment', () => {
    expect(segmentAngleHorizontal({ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 })).toBeCloseTo(0);
  });

  it('returns 90° for a vertical segment', () => {
    expect(segmentAngleHorizontal({ x: 0.5, y: 0.2 }, { x: 0.5, y: 0.9 })).toBeCloseTo(90);
  });

  it('is the complement of segmentAngleVertical', () => {
    const a = { x: 0.2, y: 0.3 };
    const b = { x: 0.8, y: 0.6 };
    expect(segmentAngleVertical(a, b) + segmentAngleHorizontal(a, b)).toBeCloseTo(90);
  });

  it('returns NaN for a zero-length segment', () => {
    expect(segmentAngleHorizontal({ x: 0.5, y: 0.5 }, { x: 0.5, y: 0.5 })).toBeNaN();
  });
});
