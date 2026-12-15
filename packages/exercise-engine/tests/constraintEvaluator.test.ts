import { describe, expect, it } from 'vitest';
import { ConstraintEvaluator } from '../src/constraints/evaluator.js';
import type { CorrectedFrame } from '../src/geometry/frame.js';
import { BLAZEPOSE } from '../src/types.js';
import type { ConstraintInput } from '@physiomirror/exercise-schema';
import { corrected, dropVisibility, FRAME_MS, limbFrame } from './helpers.js';

const KNEE_SIGNAL = {
  kind: 'angle' as const,
  a: BLAZEPOSE.LEFT_HIP,
  vertex: BLAZEPOSE.LEFT_KNEE,
  b: BLAZEPOSE.LEFT_ANKLE,
};

function makeEvaluator(constraints: ConstraintInput[]) {
  return new ConstraintEvaluator(constraints);
}

/** Evaluate a knee-angle sequence at `phase`; returns per-frame results. */
function run(
  evaluator: ConstraintEvaluator,
  kneeDegs: readonly number[],
  phase: 'hold' = 'hold',
  startMs = 0,
) {
  const history: CorrectedFrame[] = [];
  return kneeDegs.map((knee, i) => {
    const frame = corrected(limbFrame(140, knee, startMs + i * FRAME_MS));
    const r = evaluator.evaluate(frame, history, phase);
    history.push(frame);
    return r;
  });
}

const BASE: ConstraintInput = {
  id: 'knee_bend',
  signal: KNEE_SIGNAL,
  require: { min: 160 },
  dwellMs: 100,
  exitMargin: 5,
  severity: 'warning',
  category: 'form',
  blocksHold: true,
  cueKey: 'feedback.form.keep_straight',
};

describe('ConstraintEvaluator', () => {
  it('does not fire on a breach shorter than dwellMs', () => {
    const ev = makeEvaluator([BASE]);
    // 2 breaching frames ≈ 66 ms < 100 ms dwell.
    const out = run(ev, [155, 155, 178]);
    expect(out.every((r) => r.active.length === 0)).toBe(true);
    expect(out.every((r) => r.faults.length === 0)).toBe(true);
  });

  it('enters violation after dwellMs of continuous breach and exits only past exitMargin', () => {
    const ev = makeEvaluator([BASE]);
    const out = run(ev, [
      ...Array(6).fill(150), // 200 ms breach → violated
      162, // inside require.min but inside exit margin → stays violated
      162,
      170, // ≥ min+margin → episode closes
      170,
    ]);
    const violated = out.filter((r) => r.active.some((f) => f.constraintId === 'knee_bend'));
    // Breach at t=0; violation after 100 ms dwell → frames 3–7 stay violated
    // (162 is inside require.min's band but not past the 5° exit margin).
    expect(violated.length).toBe(5);
    const closed = out.flatMap((r) => r.faults);
    expect(closed).toHaveLength(1);
    expect(closed[0]).toMatchObject({
      constraintId: 'knee_bend',
      severity: 'warning',
      phase: 'hold',
    });
    expect(closed[0].onsetTs).toBeCloseTo(0, -1);
    expect(closed[0].endTs).not.toBeNull();
    expect(closed[0].peakDeviation).toBeCloseTo(10, 0); // min 160 vs 150
    expect(violated.every((f) => f.holdBlocked)).toBe(true);
  });

  it('emits exactly ONE fault when the signal oscillates across the threshold', () => {
    const ev = makeEvaluator([BASE]);
    // Dwell through the breach, then flap 158 ↔ 162 around require.min 160 —
    // always inside the 5° exit margin, so it must stay a single episode.
    const seq = [
      ...Array(5).fill(150),
      ...Array(20)
        .fill(0)
        .map((_, i) => (i % 2 === 0 ? 158 : 162)),
      170,
      170,
    ];
    const out = run(ev, seq);
    const faults = out.flatMap((r) => r.faults);
    expect(faults).toHaveLength(1);
    expect(faults[0].constraintId).toBe('knee_bend');
    // While flapping, the violation never cleared: active from frame 3
    // (dwell elapsed) through frame 24; exits at frame 25 (170).
    const activeCount = out.filter((r) => r.active.length > 0).length;
    expect(activeCount).toBe(22);
  });

  it('skips unavailable signals — never satisfied, never violated', () => {
    const ev = makeEvaluator([BASE]);
    const history: CorrectedFrame[] = [];
    const evalFrame = (knee: number, ts: number, vis = 1) => {
      const raw = limbFrame(140, knee, ts, vis);
      const frame = corrected(raw);
      const r = ev.evaluate(frame, history, 'hold');
      history.push(frame);
      return r;
    };

    // Enter a violation, then drop the ankle (signal unavailable).
    evalFrame(150, 0);
    evalFrame(150, FRAME_MS);
    evalFrame(150, 2 * FRAME_MS);
    const duringViolation = evalFrame(150, 3 * FRAME_MS);
    expect(duringViolation.active).toHaveLength(1);

    // Unavailable frames: episode stays open, nothing closes, no new faults.
    const f = limbFrame(140, 178, 4 * FRAME_MS);
    dropVisibility(f, [BLAZEPOSE.LEFT_ANKLE], 0.3);
    const r1 = ev.evaluate(corrected(f), history, 'hold');
    expect(r1.active).toHaveLength(0); // unavailable → not reported satisfied
    expect(r1.faults).toHaveLength(0);

    // Signal returns still breaching → violation resumes (not reset).
    const r2 = evalFrame(150, 5 * FRAME_MS);
    expect(r2.active).toHaveLength(1);
  });

  it('only evaluates constraints whose phases include the current phase', () => {
    const ev = makeEvaluator([{ ...BASE, phases: ['hold'] }]);
    const history: CorrectedFrame[] = [];
    const evalAt = (knee: number, ts: number, phase: 'lift' | 'hold') => {
      const frame = corrected(limbFrame(140, knee, ts));
      const r = ev.evaluate(frame, history, phase);
      history.push(frame);
      return r;
    };
    // Breaching in 'lift' — out of scope, dwell must not accumulate.
    expect(evalAt(150, 0, 'lift').active).toHaveLength(0);
    expect(evalAt(150, FRAME_MS, 'lift').active).toHaveLength(0);
    // Now in 'hold': breach starts fresh — dwell hasn't elapsed yet.
    expect(evalAt(150, 2 * FRAME_MS, 'hold').active).toHaveLength(0);
    // …and only fires after dwellMs of in-phase breach.
    const late = [
      evalAt(150, 3 * FRAME_MS, 'hold'),
      evalAt(150, 4 * FRAME_MS, 'hold'),
      evalAt(150, 5 * FRAME_MS, 'hold'),
    ];
    expect(late.at(-1)?.active).toHaveLength(1);
  });

  it('marks improving while the deviation shrinks', () => {
    const ev = makeEvaluator([BASE]);
    const out = run(ev, [150, 150, 150, 150, 152, 154, 156, 158, 170]);
    const actives = out.flatMap((r) => r.active);
    expect(actives.length).toBeGreaterThan(0);
    // After entry, each frame's deviation is smaller → improving.
    const improvingTail = actives.slice(1);
    expect(improvingTail.every((f) => f.improving)).toBe(true);
    expect(actives[0].improving).toBe(false);
  });

  it('computes holdBlocked only from active blocksHold faults', () => {
    const noBlock = makeEvaluator([{ ...BASE, id: 'soft', blocksHold: false }]);
    const out = run(noBlock, Array(8).fill(150));
    expect(out.some((r) => r.active.length === 1)).toBe(true);
    expect(out.every((r) => r.holdBlocked === false)).toBe(true);

    const blocker = makeEvaluator([BASE]);
    const out2 = run(blocker, Array(8).fill(150));
    expect(out2.at(-1)?.holdBlocked).toBe(true);
  });

  it('flush() closes open episodes at session end', () => {
    const ev = makeEvaluator([BASE]);
    run(ev, Array(8).fill(150));
    const flushed = ev.flush(10_000);
    expect(flushed).toHaveLength(1);
    expect(flushed[0].endTs).toBe(10_000);
  });
});
