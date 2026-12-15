import { describe, expect, it } from 'vitest';
import { DEFAULT_VISIBILITY_THRESHOLD, requiredLandmarksVisible } from '../src/visibility.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE } from '../src/types.js';

describe('requiredLandmarksVisible', () => {
  it('returns true when all required landmarks meet the default threshold', () => {
    const frame = makePoseFrame(0);
    expect(requiredLandmarksVisible(frame, [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE])).toBe(true);
  });

  it('returns false when any required landmark is below the threshold', () => {
    const frame = makePoseFrame(0, {
      [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.5, 0.7, 0, 0.3),
    });
    expect(requiredLandmarksVisible(frame, [BLAZEPOSE.LEFT_HIP, BLAZEPOSE.LEFT_KNEE])).toBe(false);
  });

  it('accepts visibility exactly at the threshold boundary', () => {
    const frame = makePoseFrame(0, {
      [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.5, 0.7, 0, DEFAULT_VISIBILITY_THRESHOLD),
    });
    expect(requiredLandmarksVisible(frame, [BLAZEPOSE.LEFT_KNEE])).toBe(true);
  });

  it('honours a custom threshold', () => {
    const frame = makePoseFrame(0, {
      [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.5, 0.7, 0, 0.7),
    });
    expect(requiredLandmarksVisible(frame, [BLAZEPOSE.LEFT_KNEE], 0.8)).toBe(false);
    expect(requiredLandmarksVisible(frame, [BLAZEPOSE.LEFT_KNEE], 0.7)).toBe(true);
  });

  it('returns true for an empty index list', () => {
    expect(requiredLandmarksVisible(makePoseFrame(0), [])).toBe(true);
  });

  it('fails closed on an out-of-range index', () => {
    expect(requiredLandmarksVisible(makePoseFrame(0), [999])).toBe(false);
  });
});
