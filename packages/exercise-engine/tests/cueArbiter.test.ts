import { describe, expect, it } from 'vitest';
import { CueArbiter } from '../src/constraints/cueArbiter.js';
import type { ActiveFault } from '../src/constraints/types.js';

function fault(over: Partial<ActiveFault>): ActiveFault {
  return {
    constraintId: 'c',
    severity: 'warning',
    category: 'form',
    cueKey: 'cue.default',
    highlightLandmarks: [],
    onsetTs: 0,
    deviation: 5,
    peakDeviation: 5,
    improving: false,
    blocksHold: false,
    invalidatesRep: false,
    ...over,
  };
}

describe('CueArbiter', () => {
  it('shows only the highest-ranked of simultaneous violations', () => {
    const arbiter = new CueArbiter();
    const r = arbiter.update(0, [
      fault({ constraintId: 'a', category: 'rom', cueKey: 'cue.rom' }),
      fault({ constraintId: 'b', category: 'safety', cueKey: 'cue.safety' }),
      fault({ constraintId: 'c', category: 'compensation', cueKey: 'cue.comp' }),
    ]);
    expect(r.cue?.cueKey).toBe('cue.safety');
    expect(r.cueChanged).toBe(true);
  });

  it('suppresses a cue while the patient is self-correcting (improving)', () => {
    const arbiter = new CueArbiter();
    const r = arbiter.update(0, [fault({ constraintId: 'a', improving: true })]);
    expect(r.cue).toBeNull();
    // …but once it stalls, the cue surfaces.
    const r2 = arbiter.update(4000, [fault({ constraintId: 'a', improving: false })]);
    expect(r2.cue?.cueKey).toBe('cue.default');
  });

  it('enforces the global min gap between cue changes', () => {
    const arbiter = new CueArbiter({ minGapMs: 2500 });
    expect(arbiter.update(0, [fault({ constraintId: 'a', cueKey: 'cue.a' })]).cue?.cueKey).toBe(
      'cue.a',
    );
    // A higher-rank fault arrives inside the gap — current cue still violated,
    // so it stays rather than flapping.
    const r = arbiter.update(1000, [
      fault({ constraintId: 'a', cueKey: 'cue.a' }),
      fault({ constraintId: 'b', cueKey: 'cue.b', category: 'safety', severity: 'critical' }),
    ]);
    expect(r.cue?.cueKey).toBe('cue.a');
    expect(r.cueChanged).toBe(false);
    // Past the gap it switches.
    const r2 = arbiter.update(4000, [
      fault({ constraintId: 'a', cueKey: 'cue.a' }),
      fault({ constraintId: 'b', cueKey: 'cue.b', category: 'safety', severity: 'critical' }),
    ]);
    expect(r2.cue?.cueKey).toBe('cue.b');
    expect(r2.cueChanged).toBe(true);
  });

  it('enforces the per-cue cooldown', () => {
    const arbiter = new CueArbiter({ perCueCooldownMs: 5000, minGapMs: 0 });
    arbiter.update(0, [fault({ constraintId: 'a', cueKey: 'cue.a' })]);
    arbiter.update(500, []); // cue clears
    // cue.a re-violates inside its 5 s cooldown → silence.
    const r = arbiter.update(2000, [fault({ constraintId: 'a', cueKey: 'cue.a' })]);
    expect(r.cue).toBeNull();
    // After cooldown it may be shown again.
    const r2 = arbiter.update(6000, [fault({ constraintId: 'a', cueKey: 'cue.a' })]);
    expect(r2.cue?.cueKey).toBe('cue.a');
  });

  it('escalates after maxCorrectionsPerRep cues: pause + demo, once per rep', () => {
    const arbiter = new CueArbiter({ maxCorrectionsPerRep: 3, minGapMs: 0, perCueCooldownMs: 0 });
    // Three distinct corrections in one rep.
    for (const [i, key] of ['cue.1', 'cue.2', 'cue.3'].entries()) {
      const r = arbiter.update(i * 100, [fault({ constraintId: key, cueKey: key })]);
      expect(r.cue?.cueKey).toBe(key);
    }
    // The 4th triggers escalation — pause session + show demo.
    const esc = arbiter.update(400, [fault({ constraintId: 'cue.4', cueKey: 'cue.4' })]);
    expect(esc.cue).toBeNull();
    expect(esc.escalation).toEqual({
      kind: 'pause_session',
      reason: 'max_corrections_per_rep',
      showDemo: true,
    });
    // Escalation fires once; further frames are silent.
    const again = arbiter.update(500, [fault({ constraintId: 'cue.5', cueKey: 'cue.5' })]);
    expect(again.escalation).toBeNull();
    expect(again.cue).toBeNull();
    // A new rep resets the budget.
    arbiter.onRepBoundary();
    const next = arbiter.update(600, [fault({ constraintId: 'cue.6', cueKey: 'cue.6' })]);
    expect(next.cue?.cueKey).toBe('cue.6');
  });

  it('emits silence when nothing is violated', () => {
    const arbiter = new CueArbiter();
    expect(arbiter.update(0, []).cue).toBeNull();
    expect(arbiter.update(0, []).cueChanged).toBe(false);
  });
});
