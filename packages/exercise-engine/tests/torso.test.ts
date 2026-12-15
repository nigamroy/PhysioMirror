/**
 * Torso-length normalization (P0-T2): the engine's body-relative ruler.
 * Mean of shoulder→hip distances in corrected space; null = tracking
 * failure, never zero.
 */

import { describe, expect, it } from 'vitest';
import { correctFrame, frameGeometry } from '../src/geometry/frame.js';
import { torsoLength } from '../src/geometry/torso.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE } from '../src/types.js';
import { corrected } from './helpers.js';

function torsoFrame(
  left: { shoulder: [number, number]; hip: [number, number]; vis?: number },
  right: { shoulder: [number, number]; hip: [number, number]; vis?: number },
) {
  return corrected(
    makePoseFrame(0, {
      [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(...left.shoulder, 0, left.vis ?? 1),
      [BLAZEPOSE.LEFT_HIP]: makeLandmark(...left.hip, 0, left.vis ?? 1),
      [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(...right.shoulder, 0, right.vis ?? 1),
      [BLAZEPOSE.RIGHT_HIP]: makeLandmark(...right.hip, 0, right.vis ?? 1),
    }),
  );
}

describe('torsoLength', () => {
  it('returns the mean of both shoulder→hip distances', () => {
    // Left side: dist((0.4,0.2)→(0.4,0.5)) = 0.3. Right: 0.4.
    const frame = torsoFrame(
      { shoulder: [0.4, 0.2], hip: [0.4, 0.5] },
      { shoulder: [0.6, 0.2], hip: [0.6, 0.6] },
    );
    expect(torsoLength(frame)).toBeCloseTo(0.35);
  });

  it('uses the surviving side when the other fails the visibility gate', () => {
    const frame = torsoFrame(
      { shoulder: [0.4, 0.2], hip: [0.4, 0.5], vis: 0.2 }, // left gated out
      { shoulder: [0.6, 0.2], hip: [0.6, 0.6] },
    );
    expect(torsoLength(frame)).toBeCloseTo(0.4);

    const mirrored = torsoFrame(
      { shoulder: [0.4, 0.2], hip: [0.4, 0.5] },
      { shoulder: [0.6, 0.2], hip: [0.6, 0.6], vis: 0.1 }, // right gated out
    );
    expect(torsoLength(mirrored)).toBeCloseTo(0.3);
  });

  it('returns null when both sides fail — a tracking failure, not zero', () => {
    const frame = torsoFrame(
      { shoulder: [0.4, 0.2], hip: [0.4, 0.5], vis: 0.1 },
      { shoulder: [0.6, 0.2], hip: [0.6, 0.6], vis: 0.1 },
    );
    expect(torsoLength(frame)).toBeNull();
  });

  it('treats a coincident shoulder/hip pair as failed (never zero)', () => {
    const frame = torsoFrame(
      { shoulder: [0.4, 0.5], hip: [0.4, 0.5] }, // zero-length left side
      { shoulder: [0.6, 0.2], hip: [0.6, 0.6] },
    );
    expect(torsoLength(frame)).toBeCloseTo(0.4); // falls back to right side
  });

  it('honours a custom visibility threshold', () => {
    const frame = torsoFrame(
      { shoulder: [0.4, 0.2], hip: [0.4, 0.5], vis: 0.7 },
      { shoulder: [0.6, 0.2], hip: [0.6, 0.6], vis: 0.7 },
    );
    expect(torsoLength(frame, 0.8)).toBeNull();
    expect(torsoLength(frame, 0.7)).toBeCloseTo(0.35);
  });

  it('measures in corrected space — x distances scale with aspect', () => {
    // Shoulder→hip purely horizontal, 0.2 normalized-x apart on 16:9.
    const raw = makePoseFrame(0, {
      [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(0.3, 0.4, 0, 1),
      [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.5, 0.4, 0, 1),
      [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(0.3, 0.4, 0, 0.1),
      [BLAZEPOSE.RIGHT_HIP]: makeLandmark(0.5, 0.4, 0, 0.1),
    });
    const correctedFrame = correctFrame(raw, frameGeometry(16, 9));
    expect(torsoLength(correctedFrame)).toBeCloseTo(0.2 * (16 / 9));
  });
});
