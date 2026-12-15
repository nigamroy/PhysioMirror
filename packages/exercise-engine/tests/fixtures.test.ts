import { describe, expect, it } from 'vitest';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE_LANDMARK_COUNT } from '../src/types.js';

describe('fixtures', () => {
  it('makeLandmark defaults to centered and fully visible', () => {
    expect(makeLandmark()).toEqual({ x: 0.5, y: 0.5, z: 0, visibility: 1 });
  });

  it('makePoseFrame returns 33 landmarks and keeps the timestamp', () => {
    const frame = makePoseFrame(1234);
    expect(frame.landmarks).toHaveLength(BLAZEPOSE_LANDMARK_COUNT);
    expect(frame.timestampMs).toBe(1234);
  });

  it('makePoseFrame applies per-index overrides', () => {
    const nose = makeLandmark(0.1, 0.2, 0.3, 0.9);
    const frame = makePoseFrame(0, { 0: nose });
    expect(frame.landmarks[0]).toEqual(nose);
    expect(frame.landmarks[1]).toEqual(makeLandmark());
  });
});
