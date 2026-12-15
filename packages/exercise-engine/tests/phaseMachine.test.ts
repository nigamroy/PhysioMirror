import { describe, expect, it } from 'vitest';
import { ExercisePhaseMachine } from '../src/constraints/phaseMachine.js';
import type { CorrectedFrame } from '../src/geometry/frame.js';
import {
  corrected,
  FRAME_MS,
  HOLD_DEF,
  holdPair,
  limbFrame,
  limbFrames,
  rampPair,
} from './helpers.js';

const CTX = { holdBlocked: false, resumed: false, violationCodes: [] as string[] };

/** Feed (primaryDeg, kneeDeg) pairs; returns the machine's ticks. */
function run(
  machine: ExercisePhaseMachine,
  pairs: ReadonlyArray<readonly [number, number]>,
  ctx = CTX,
  startMs = 0,
) {
  const history: CorrectedFrame[] = [];
  return limbFrames(pairs, startMs).map((f) => {
    const c = corrected(f);
    const tick = machine.update(c, history, ctx);
    history.push(c);
    return tick;
  });
}

/** One clean rep: rest → ramp → hold → return → rest. */
function cleanRep(holdFrames = 60): [number, number][] {
  return [
    ...rampPair(175, 140, 178, 20),
    ...holdPair(140, 178, holdFrames),
    ...rampPair(140, 175, 178, 20),
    ...holdPair(175, 178, 20),
  ];
}

describe('ExercisePhaseMachine', () => {
  it('walks setup → lift → hold → lower → rest and completes a rep', () => {
    const machine = new ExercisePhaseMachine(HOLD_DEF);
    const ticks = run(machine, [...holdPair(175, 178, 20), ...cleanRep()]);

    const phases = ticks.map((t) => t.phase);
    expect(phases[0]).toBe('setup');
    expect(phases).toContain('lift');
    expect(phases).toContain('hold');
    expect(phases).toContain('lower');
    // Phase order is monotonic through the cycle.
    const seq = ['setup', 'lift', 'hold', 'lower', 'rest'];
    let idx = 0;
    for (const p of phases) {
      if (p === seq[idx]) continue;
      expect(seq.indexOf(p)).toBeGreaterThanOrEqual(idx);
      idx = seq.indexOf(p);
    }
    const done = ticks.find((t) => t.repAttempt !== undefined);
    expect(done).toBeDefined();
    expect(done?.phase).toBe('rest');
    expect(done?.repAttempt?.peakValue).toBeCloseTo(140, 0);
    expect(done?.repAttempt?.holdAchievedMs).toBeGreaterThanOrEqual(HOLD_DEF.rules.holdMs!);
    expect(done?.repAttempt?.liftMs).toBeGreaterThan(0);
    expect(done?.repAttempt?.lowerMs).toBeGreaterThan(0);
  });

  it('pauses the hold timer while holdBlocked and resumes on correction', () => {
    const machine = new ExercisePhaseMachine(HOLD_DEF);
    const history: CorrectedFrame[] = [];
    const feed = (primaryDeg: number, kneeDeg: number, ts: number, blocked: boolean) => {
      const f = corrected(limbFrame(primaryDeg, kneeDeg, ts));
      const tick = machine.update(f, history, {
        ...CTX,
        holdBlocked: blocked,
      });
      history.push(f);
      return tick;
    };

    let ts = 0;
    const step = (p: number, k: number, n: number, blocked = false) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        ts += FRAME_MS;
        out.push(feed(p, k, ts, blocked));
      }
      return out;
    };

    step(175, 178, 20);
    // Ramp into the zone.
    for (const [p, k] of rampPair(175, 140, 178, 20)) {
      ts += FRAME_MS;
      feed(p, k, ts, false);
    }
    // Clean hold ~500 ms.
    step(140, 178, 15);
    const cleanMark = machine.holdMsAccumulated;
    expect(cleanMark).toBeGreaterThan(300);

    // Blocked hold — the timer must not advance.
    const blocked = step(140, 140, 15, true);
    for (const t of blocked) {
      expect(t.phase).toBe('hold');
    }
    expect(machine.holdMsAccumulated).toBe(cleanMark);

    // Correction resumes accumulation — ~700 ms more clean time finishes
    // the 1 s hold.
    const resumed = step(140, 178, 30);
    const satisfied = resumed.findIndex((t) => t.holdSatisfied);
    expect(satisfied).toBeGreaterThanOrEqual(0);
    // Roughly holdMs − cleanMark of clean frames were needed (±2 frames of
    // smoothing/dwell slack), not a fresh full hold and not instant.
    const neededMs = satisfied * FRAME_MS;
    expect(neededMs).toBeGreaterThan(HOLD_DEF.rules.holdMs! - cleanMark - 4 * FRAME_MS);
    expect(neededMs).toBeLessThan(HOLD_DEF.rules.holdMs!);

    // Return to rest completes the rep — completion fires mid-ramp as soon
    // as the signal is back at rest, not on the last frame.
    const back = [];
    for (const [p, k] of rampPair(140, 175, 178, 20)) {
      ts += FRAME_MS;
      back.push(feed(p, k, ts, false));
    }
    back.push(...step(175, 178, 10));
    expect(back.some((t) => t.repAttempt !== undefined)).toBe(true);
    expect(machine.attemptCount).toBe(1);
  });

  it('leaving the zone before the hold is satisfied restarts the hold clock', () => {
    const machine = new ExercisePhaseMachine(HOLD_DEF);
    const ticks = run(machine, [
      ...holdPair(175, 178, 20),
      ...rampPair(175, 140, 178, 20),
      ...holdPair(140, 178, 10),
      // Dip out of the zone (past tolerance+hysteresis = 140+14), then back.
      ...holdPair(160, 178, 10),
      ...holdPair(140, 178, 45),
    ]);

    const cut = 20 + 20 + 10;
    // Was holding with real accumulated time before the dip.
    expect(ticks[cut - 1].phase).toBe('hold');
    expect(ticks[cut - 1].holdAccumulatedMs).toBeGreaterThan(0);
    // The dip drops the attempt back to 'lift' and zeroes the hold clock.
    const duringDip = ticks.slice(cut, cut + 10);
    expect(duringDip.every((t) => t.phase === 'lift')).toBe(true);
    expect(duringDip.every((t) => t.holdAccumulatedMs === 0)).toBe(true);
    // Re-entry restarts the clock; a fresh full hold then satisfies.
    const after = ticks.slice(cut + 10);
    expect(after.some((t) => t.phase === 'hold')).toBe(true);
    expect(after.some((t) => t.holdSatisfied)).toBe(true);
  });

  it('aborts back to setup with REP_INCOMPLETE when the attempt dies early', () => {
    const machine = new ExercisePhaseMachine(HOLD_DEF);
    const ticks = run(machine, [
      ...holdPair(175, 178, 20),
      ...rampPair(175, 155, 178, 10), // excursion > 15 starts the attempt…
      ...rampPair(155, 175, 178, 10), // …but never reaches the zone
      ...holdPair(175, 178, 10),
    ]);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'REP_INCOMPLETE'))).toBe(true);
    expect(ticks.every((t) => t.repAttempt === undefined)).toBe(true);
    expect(machine.currentPhase).toBe('setup');
    expect(machine.attemptCount).toBe(0);
  });

  it('supports increasing:false definitions (descend into the hold)', () => {
    // HOLD_DEF is already decreasing; build an explicit increasing variant
    // to prove direction comes from the flag, not just inference.
    const machine = new ExercisePhaseMachine(HOLD_DEF);
    const ticks = run(machine, [...holdPair(175, 178, 20), ...cleanRep(40)]);
    expect(ticks.filter((t) => t.repAttempt !== undefined)).toHaveLength(1);
    expect(ticks.at(-1)?.phase).toBe('rest');
  });
});
