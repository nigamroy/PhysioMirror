import { describe, expect, it } from 'vitest';

import {
  LANDMARK_COUNT,
  MIN_VISIBILITY,
  POSE_BONES,
  frameAspect,
  isVisible,
  normalizeRepRange,
  normalizeRepRanges,
  projectLandmark,
  recordingAspect,
  repIndexAtFrame,
} from '@/lib/replay';

describe('POSE_BONES', () => {
  it('references only valid BlazePose landmark indices', () => {
    for (const [a, b] of POSE_BONES) {
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(LANDMARK_COUNT);
      expect(b).toBeLessThan(LANDMARK_COUNT);
    }
  });

  it('includes the core skeleton connections', () => {
    // shoulders, hips, torso diagonals, left leg chain
    expect(POSE_BONES).toContainEqual([11, 12]);
    expect(POSE_BONES).toContainEqual([23, 24]);
    expect(POSE_BONES).toContainEqual([11, 23]);
    expect(POSE_BONES).toContainEqual([23, 25]);
    expect(POSE_BONES).toContainEqual([25, 27]);
  });
});

describe('aspect correction', () => {
  it('uses imageSize when present', () => {
    expect(frameAspect({ imageSize: { width: 1280, height: 720 } })).toBeCloseTo(1280 / 720);
    expect(frameAspect({ imageSize: { width: 720, height: 1280 } })).toBeCloseTo(720 / 1280);
  });

  it('falls back to square when imageSize is missing or degenerate', () => {
    expect(frameAspect(undefined)).toBe(1);
    expect(frameAspect({})).toBe(1);
    expect(frameAspect({ imageSize: { width: 0, height: 720 } })).toBe(1);
  });

  it('recordingAspect uses the first frame carrying imageSize', () => {
    expect(recordingAspect([{}, { imageSize: { width: 1920, height: 1080 } }, {}])).toBeCloseTo(
      1920 / 1080,
    );
    expect(recordingAspect([])).toBe(1);
  });

  it('projectLandmark scales x by aspect, leaves y alone', () => {
    // A landmark at x=0.5 on a 16:9 frame projects to ~0.89 — no squash.
    expect(projectLandmark({ x: 0.5, y: 0.25 }, 16 / 9)).toEqual({
      x: 0.5 * (16 / 9),
      y: 0.25,
    });
    expect(projectLandmark({ x: 0.3, y: 0.6 }, 1)).toEqual({ x: 0.3, y: 0.6 });
  });
});

describe('isVisible', () => {
  it('honours the visibility floor', () => {
    expect(isVisible({ visibility: MIN_VISIBILITY })).toBe(true);
    expect(isVisible({ visibility: MIN_VISIBILITY - 0.01 })).toBe(false);
  });
});

describe('rep ranges', () => {
  it('normalizes stored {repIndex,startIndex,endIndex} rows', () => {
    expect(normalizeRepRange({ repIndex: 0, startIndex: 10, endIndex: 30 })).toEqual({
      repIndex: 0,
      startIndex: 10,
      endIndex: 30,
    });
  });

  it('accepts the startFrame/endFrame contract variant', () => {
    expect(normalizeRepRange({ repIndex: 1, startFrame: 40, endFrame: 60 })).toEqual({
      repIndex: 1,
      startIndex: 40,
      endIndex: 60,
    });
  });

  it('rejects malformed rows and sorts ascending', () => {
    const ranges = normalizeRepRanges([
      { repIndex: 2, startIndex: 50, endIndex: 60 },
      'junk',
      { repIndex: 0, startIndex: 10, endIndex: 5 }, // inverted
      null,
      { repIndex: 1, startIndex: 20, endIndex: 40 },
    ]);
    expect(ranges).toEqual([
      { repIndex: 1, startIndex: 20, endIndex: 40 },
      { repIndex: 2, startIndex: 50, endIndex: 60 },
    ]);
  });

  it('repIndexAtFrame finds the covering range', () => {
    const ranges = [
      { repIndex: 0, startIndex: 0, endIndex: 15 },
      { repIndex: 1, startIndex: 20, endIndex: 35 },
    ];
    expect(repIndexAtFrame(ranges, 0)).toBe(0);
    expect(repIndexAtFrame(ranges, 15)).toBe(0); // inclusive
    expect(repIndexAtFrame(ranges, 18)).toBeNull();
    expect(repIndexAtFrame(ranges, 35)).toBe(1);
    expect(repIndexAtFrame([], 5)).toBeNull();
  });
});
