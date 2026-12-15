import { describe, expect, it } from 'vitest';
import { TrackingGate } from '../src/gating/trackingGate.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE } from '../src/types.js';
import { corrected, dropVisibility, FRAME_MS, HOLD_DEF, limbFrame } from './helpers.js';

const LEG = [BLAZEPOSE.LEFT_KNEE, BLAZEPOSE.LEFT_ANKLE];

/** Side-view HOLD_DEF frame at rest. */
function good(ts: number) {
  return corrected(limbFrame(175, 178, ts));
}

/** Rest frame with the left leg occluded. */
function occluded(ts: number) {
  const f = limbFrame(175, 178, ts);
  dropVisibility(f, LEG);
  return corrected(f);
}

/**
 * Same skeleton but shoulders spread wide apart — reads as a front view to
 * the shoulderWidth ÷ torsoLength check.
 */
function frontFacing(ts: number) {
  return corrected(
    makePoseFrame(ts, {
      [BLAZEPOSE.LEFT_SHOULDER]: makeLandmark(0.35, 0.4),
      [BLAZEPOSE.RIGHT_SHOULDER]: makeLandmark(0.65, 0.4),
      [BLAZEPOSE.LEFT_HIP]: makeLandmark(0.42, 0.7),
      [BLAZEPOSE.RIGHT_HIP]: makeLandmark(0.58, 0.7),
      [BLAZEPOSE.LEFT_KNEE]: makeLandmark(0.44, 0.85),
      [BLAZEPOSE.LEFT_ANKLE]: makeLandmark(0.44, 0.95),
    }),
  );
}

describe('TrackingGate', () => {
  it('tolerates dropouts shorter than dropoutGraceMs by holding the last good frame', () => {
    const gate = new TrackingGate(HOLD_DEF, { dropoutGraceMs: 500 });
    expect(gate.update(good(0)).state).toBe('tracking');

    // 10 dropped frames ≈ 333 ms < 500 ms grace.
    let last;
    for (let i = 1; i <= 10; i++) {
      last = gate.update(occluded(i * FRAME_MS));
    }
    expect(last?.state).toBe('grace');
    // The held frame carries the last good landmarks at the current ts.
    expect(last?.frame).not.toBeNull();
    expect(last?.frame?.timestampMs).toBe(10 * FRAME_MS);
    expect(last?.frame?.landmarks[BLAZEPOSE.LEFT_KNEE].visibility).toBeGreaterThanOrEqual(0.6);
    expect(last?.events).toHaveLength(0);
  });

  it('flips to lost after the grace window, emits TRACKING_LOST once, recovers once', () => {
    const gate = new TrackingGate(HOLD_DEF, { dropoutGraceMs: 300 });
    gate.update(good(0));

    const events: string[] = [];
    // ~1 s of occlusion (30 frames at 33 ms).
    for (let i = 1; i <= 30; i++) {
      const r = gate.update(occluded(i * FRAME_MS));
      events.push(...r.events.map((e) => e.code));
      if (i > 10) {
        expect(r.frame).toBeNull();
        expect(r.state).toBe('lost');
      }
    }
    expect(events.filter((c) => c === 'TRACKING_LOST')).toHaveLength(1);

    const r = gate.update(good(31 * FRAME_MS));
    expect(r.state).toBe('tracking');
    expect(r.recovered).toBe(true);
    expect(r.events.map((e) => e.code)).toContain('TRACKING_RECOVERED');
  });

  it('suspends scoring on a persistent view mismatch for a side-view exercise', () => {
    const gate = new TrackingGate(HOLD_DEF, { viewMismatchDwellMs: 200 });
    expect(gate.update(good(0)).state).toBe('tracking');

    // Front-facing shoulders: below the dwell window scoring continues…
    let r = gate.update(frontFacing(FRAME_MS));
    expect(r.state).toBe('tracking');
    expect(r.frame).not.toBeNull();

    // …and past it the gate suspends with a single VIEW_MISMATCH.
    const codes: string[] = [];
    for (let i = 2; i <= 15; i++) {
      r = gate.update(frontFacing(i * FRAME_MS));
      codes.push(...r.events.map((e) => e.code));
    }
    expect(r.state).toBe('view_mismatch');
    expect(r.frame).toBeNull();
    expect(codes.filter((c) => c === 'VIEW_MISMATCH')).toHaveLength(1);

    // Correction clears it.
    const ok = gate.update(good(20 * FRAME_MS));
    expect(ok.state).toBe('tracking');
    expect(ok.frame).not.toBeNull();
  });

  it('flags narrow shoulders as a mismatch for a front-view exercise', () => {
    const frontDef = { ...HOLD_DEF, cameraView: 'front' as const };
    const gate = new TrackingGate(frontDef, { viewMismatchDwellMs: 100 });
    let r = gate.update(good(0));
    for (let i = 1; i <= 10; i++) {
      r = gate.update(good(i * FRAME_MS));
    }
    expect(r.state).toBe('view_mismatch');
  });

  it('skips the view check while a rep is in flight', () => {
    const gate = new TrackingGate(HOLD_DEF, { viewMismatchDwellMs: 100 });
    gate.update(good(0));
    let r;
    for (let i = 1; i <= 15; i++) {
      r = gate.update(frontFacing(i * FRAME_MS), { inFlight: true });
    }
    expect(r?.state).toBe('tracking');
  });
});
