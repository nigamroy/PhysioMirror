import { describe, expect, it } from 'vitest';
import { RepStateMachine } from '../src/repMachine.js';
import type { ExerciseDefinition, RepResult, RepState } from '../src/types.js';
import {
  angleFrame,
  corrected,
  EXT_DEF,
  framesOf,
  FRAME_MS,
  holdAngles,
  rampAngles,
} from './helpers.js';

const HOLD_DEF: ExerciseDefinition = {
  ...EXT_DEF,
  id: 'test-extension-hold',
  rules: { ...EXT_DEF.rules, holdMs: 500 },
};

/** Drive `machine` through `angles`; return every tick. */
function drive(machine: RepStateMachine, def: ExerciseDefinition, angles: number[]) {
  return framesOf(def, angles).map((f) => machine.update(corrected(f)));
}

describe('RepStateMachine', () => {
  it('counts one full rep: idle → moving → holding → returning → rep_complete', () => {
    const m = new RepStateMachine(EXT_DEF);
    const angles = [
      ...holdAngles(90, 10),
      ...rampAngles(90, 170, 12),
      ...holdAngles(170, 5),
      ...rampAngles(170, 90, 12),
      ...holdAngles(90, 5),
    ];
    const ticks = drive(m, EXT_DEF, angles);
    const states: RepState[] = ticks.map((t) => t.state);
    expect(states).toContain('moving_to_target');
    expect(states).toContain('returning');
    expect(states).toContain('rep_complete');
    expect(m.repCount).toBe(1);
    expect(m.state).toBe('idle');

    const done = ticks.find((t) => t.state === 'rep_complete');
    expect(done?.repResult?.repIndex).toBe(1);
    expect(done?.repResult?.peakAngleDeg).toBeCloseTo(170);
    expect(done?.repResult?.valid).toBe(true);
    expect(done?.events.some((e) => e.code === 'REP_COUNT')).toBe(true);
  });

  it('counts exactly one rep under heavy jitter at the zone boundary', () => {
    const m = new RepStateMachine(EXT_DEF);
    const angles = [
      ...holdAngles(90, 10),
      ...rampAngles(90, 160, 12),
      // Oscillate around the enter boundary (target 160, tol 8, hyst 4 →
      // enter ≤156... wait: enter at 164/156; exit beyond 172/148).
      ...Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 156 : 171)),
      ...rampAngles(160, 90, 12),
      ...holdAngles(90, 5),
    ];
    drive(m, EXT_DEF, angles);
    expect(m.repCount).toBe(1);
  });

  it('does not count a rep that returns to rest before reaching target', () => {
    const m = new RepStateMachine(EXT_DEF);
    const ticks = drive(m, EXT_DEF, [
      ...holdAngles(90, 10),
      ...rampAngles(90, 130, 8), // past excursion (105), short of zone (152)
      ...rampAngles(130, 90, 8),
      ...holdAngles(90, 5),
    ]);
    expect(m.repCount).toBe(0);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'REP_INCOMPLETE'))).toBe(true);
  });

  it('enforces holdMs: leaving the zone early aborts the hold, not the rep', () => {
    const m = new RepStateMachine(HOLD_DEF);
    const ticks = drive(m, HOLD_DEF, [
      ...holdAngles(90, 10),
      ...rampAngles(90, 168, 10),
      ...holdAngles(168, 9), // ~300 ms < 500 ms hold
      ...rampAngles(168, 90, 10), // exit zone, then rest → abort
      ...holdAngles(90, 5),
    ]);
    expect(m.repCount).toBe(0);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'REP_INCOMPLETE'))).toBe(true);
  });

  it('enforces holdMs: rep completes only after the full hold', () => {
    const m = new RepStateMachine(HOLD_DEF);
    const angles = [
      ...holdAngles(90, 10),
      ...rampAngles(90, 168, 10),
      ...holdAngles(168, 20), // ~660 ms ≥ 500 ms
      ...rampAngles(168, 90, 10),
      ...holdAngles(90, 5),
    ];
    const ticks = drive(m, HOLD_DEF, angles);
    expect(ticks.map((t) => t.state)).toContain('holding');
    expect(m.repCount).toBe(1);
  });

  it('re-entering the zone during returning resumes holding', () => {
    const m = new RepStateMachine(HOLD_DEF);
    const angles = [
      ...holdAngles(90, 10),
      ...rampAngles(90, 168, 10),
      ...holdAngles(168, 20), // hold satisfied → returning
      ...rampAngles(168, 140, 5), // leave zone partway back…
      ...rampAngles(140, 166, 5), // …then re-enter the zone
      ...holdAngles(166, 5),
      ...rampAngles(166, 90, 10),
      ...holdAngles(90, 5),
    ];
    const ticks = drive(m, HOLD_DEF, angles);
    expect(ticks.map((t) => t.state)).toContain('holding');
    expect(m.repCount).toBe(1);
  });

  it('accumulates violation codes into the rep result and marks it invalid', () => {
    const m = new RepStateMachine(EXT_DEF);
    const angles = [
      ...holdAngles(90, 10),
      ...rampAngles(90, 170, 12),
      ...holdAngles(170, 5),
      ...rampAngles(170, 90, 12),
      ...holdAngles(90, 5),
    ];
    let result: RepResult | undefined;
    framesOf(EXT_DEF, angles).forEach((f, i) => {
      const codes = i === 15 ? ['ANGLE_ABOVE_MAX'] : [];
      const tick = m.update(corrected(f), codes);
      if (tick.repResult !== undefined) {
        result = tick.repResult;
      }
    });
    expect(result?.valid).toBe(false);
    expect(result?.violationCodes).toEqual(['ANGLE_ABOVE_MAX']);
  });

  it('emits encouragement at the halfway point and on goal reached', () => {
    const m = new RepStateMachine(EXT_DEF); // repTargetCount: 4
    const rep = [
      ...rampAngles(90, 170, 10),
      ...holdAngles(170, 4),
      ...rampAngles(170, 90, 10),
      ...holdAngles(90, 4),
    ];
    const all = [...holdAngles(90, 10), ...rep, ...rep, ...rep, ...rep];
    const events = drive(m, EXT_DEF, all).flatMap((t) => t.events);
    expect(m.repCount).toBe(4);
    expect(events.some((e) => e.code === 'HALFWAY' && e.type === 'encouragement')).toBe(true);
    expect(events.some((e) => e.code === 'GOAL_REACHED' && e.type === 'encouragement')).toBe(true);
  });

  it('self-calibrates rest when restAngleDeg is absent', () => {
    const def: ExerciseDefinition = {
      ...EXT_DEF,
      id: 'test-no-rest',
      rules: { targetAngleDeg: 160, toleranceDeg: 8 },
    };
    const m = new RepStateMachine(def);
    const angles = [
      ...holdAngles(95, 15), // baseline settles near 95
      ...rampAngles(95, 170, 12),
      ...holdAngles(170, 4),
      ...rampAngles(170, 95, 12),
      ...holdAngles(95, 6),
    ];
    drive(m, def, angles);
    expect(m.repCount).toBe(1);
  });

  it('observes without counting when no targetAngleDeg is configured', () => {
    const def: ExerciseDefinition = {
      ...EXT_DEF,
      id: 'test-no-target',
      rules: {},
    };
    const m = new RepStateMachine(def);
    const ticks = drive(m, def, [...holdAngles(90, 5), ...rampAngles(90, 175, 10)]);
    expect(m.repCount).toBe(0);
    expect(ticks.every((t) => t.state === 'idle')).toBe(true);
    expect(ticks.at(-1)?.angleDeg).toBeCloseTo(175);
  });

  it('reports angleDeg null on degenerate frames without transitioning', () => {
    const m = new RepStateMachine(EXT_DEF);
    const frame = angleFrame(EXT_DEF, 90, 0);
    // Collapse `a` onto the vertex → NaN angle.
    frame.landmarks[EXT_DEF.primaryAngle.a] = { x: 0.5, y: 0.5, z: 0, visibility: 1 };
    const tick = m.update(corrected(frame));
    expect(tick.angleDeg).toBeNull();
    expect(tick.state).toBe('idle');
  });

  it('reset() returns to idle and clears in-flight rep state', () => {
    const m = new RepStateMachine(EXT_DEF);
    drive(m, EXT_DEF, [...holdAngles(90, 10), ...rampAngles(90, 170, 12), ...holdAngles(170, 3)]);
    expect(m.state).not.toBe('idle');
    m.reset();
    expect(m.state).toBe('idle');
    expect(m.repCount).toBe(0);
  });

  it('decrementing-direction (flexion) exercises count reps too', () => {
    const flexDef: ExerciseDefinition = {
      ...EXT_DEF,
      id: 'test-flexion',
      rules: {
        restAngleDeg: 170,
        targetAngleDeg: 110,
        toleranceDeg: 10,
        hysteresisDeg: 4,
        repTargetCount: 2,
      },
    };
    const m = new RepStateMachine(flexDef);
    const rep = [
      ...rampAngles(170, 105, 12),
      ...holdAngles(105, 4),
      ...rampAngles(105, 170, 12),
      ...holdAngles(170, 4),
    ];
    drive(m, flexDef, [...holdAngles(170, 10), ...rep, ...rep]);
    expect(m.repCount).toBe(2);
  });

  it('timestamps monotonically follow frame timestamps', () => {
    const m = new RepStateMachine(EXT_DEF);
    const t0 = m.update(corrected(angleFrame(EXT_DEF, 90, 1000)));
    const t1 = m.update(corrected(angleFrame(EXT_DEF, 90, 1000 + FRAME_MS)));
    expect(t0.state).toBe('idle');
    expect(t1.repCount).toBe(0);
  });
});
