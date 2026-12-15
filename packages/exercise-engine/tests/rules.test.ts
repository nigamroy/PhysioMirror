import { describe, expect, it } from 'vitest';
import { evaluateRules, RuleEngine } from '../src/rules.js';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { BLAZEPOSE } from '../src/types.js';
import type { ExerciseDefinition, PoseFrame } from '../src/types.js';
import { angleFrame, corrected, EXT_DEF } from './helpers.js';

/** RuleEngine entry point expects an aspect-corrected frame. */
function evalFrame(engine: RuleEngine, frame: PoseFrame) {
  return engine.evaluate(corrected(frame));
}

const LIMITED_DEF: ExerciseDefinition = {
  ...EXT_DEF,
  id: 'test-limits',
  rules: {
    ...EXT_DEF.rules,
    minAngleDeg: 80,
    maxAngleDeg: 170,
    maxSpeedDegPerSec: 200,
  },
};

const KEEP_STRAIGHT_DEF: ExerciseDefinition = {
  ...EXT_DEF,
  id: 'test-keep-straight',
  // Primary on the arm chain, secondary on the leg chain — disjoint indices.
  primaryAngle: {
    a: BLAZEPOSE.LEFT_SHOULDER,
    vertex: BLAZEPOSE.LEFT_ELBOW,
    b: BLAZEPOSE.LEFT_WRIST,
  },
  secondaryAngle: {
    a: BLAZEPOSE.LEFT_HIP,
    vertex: BLAZEPOSE.LEFT_KNEE,
    b: BLAZEPOSE.LEFT_ANKLE,
  },
  rules: {
    ...EXT_DEF.rules,
    keepStraightToleranceDeg: 15,
    keepStraightReferenceDeg: 180,
  },
};

/** Frame with the secondary angle's `b` landmark placed to give `secondaryDeg`. */
function withSecondaryAngle(def: ExerciseDefinition, secondaryDeg: number, ts: number) {
  const frame = angleFrame(def, 120, ts);
  const spec = def.secondaryAngle;
  if (spec === undefined) return frame;
  const rad = Math.PI - (secondaryDeg * Math.PI) / 180;
  frame.landmarks[spec.a] = makeLandmark(0.3, 0.5, 0, 1);
  frame.landmarks[spec.vertex] = makeLandmark(0.5, 0.5, 0, 1);
  frame.landmarks[spec.b] = makeLandmark(
    0.5 + 0.2 * Math.cos(rad),
    0.5 + 0.2 * Math.sin(rad),
    0,
    1,
  );
  return frame;
}

describe('RuleEngine — angle_min / angle_max', () => {
  it('raises a critical safety event below the floor', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 70, 0));
    expect(out.safeToContinue).toBe(false);
    expect(out.events).toHaveLength(1);
    expect(out.events[0]).toMatchObject({
      type: 'safety',
      code: 'ANGLE_BELOW_MIN',
      severity: 'critical',
      messageKey: 'feedback.safety.angle_below_min',
    });
  });

  it('raises a critical safety event above the ceiling', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 176, 0));
    expect(out.safeToContinue).toBe(false);
    expect(out.events[0]?.code).toBe('ANGLE_ABOVE_MAX');
    expect(out.events[0]?.messageKey).toBe('feedback.safety.angle_above_max');
  });

  it('emits once per violation episode (rising edge only)', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    // Timestamps are spaced so the speed rule (200 deg/s) never fires.
    expect(evalFrame(engine, angleFrame(LIMITED_DEF, 176, 0)).events).toHaveLength(1);
    expect(evalFrame(engine, angleFrame(LIMITED_DEF, 177, 400)).events).toHaveLength(0);
    expect(evalFrame(engine, angleFrame(LIMITED_DEF, 160, 800)).events).toHaveLength(0);
    // New episode fires again.
    expect(evalFrame(engine, angleFrame(LIMITED_DEF, 176, 1200)).events).toHaveLength(1);
  });

  it('stays quiet inside the bounds', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 120, 0));
    expect(out.events).toEqual([]);
    expect(out.safeToContinue).toBe(true);
  });
});

describe('RuleEngine — max_speed_deg_per_sec', () => {
  it('fires when the primary angle moves too fast', () => {
    const engine = new RuleEngine(LIMITED_DEF); // 200 deg/s limit
    evalFrame(engine, angleFrame(LIMITED_DEF, 90, 0));
    // 60° in 33 ms ≈ 1800 deg/s.
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 150, 33));
    expect(out.events.some((e) => e.code === 'SPEED_EXCEEDED')).toBe(true);
    expect(out.events.find((e) => e.code === 'SPEED_EXCEEDED')).toMatchObject({
      type: 'safety',
      severity: 'warning',
      messageKey: 'feedback.safety.speed_exceeded',
    });
  });

  it('stays quiet below the speed limit', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    evalFrame(engine, angleFrame(LIMITED_DEF, 90, 0));
    // 4° in 33 ms ≈ 120 deg/s < 200.
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 94, 33));
    expect(out.events.some((e) => e.code === 'SPEED_EXCEEDED')).toBe(false);
  });

  it('ignores non-monotonic timestamps (no dt, no speed)', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    evalFrame(engine, angleFrame(LIMITED_DEF, 90, 100));
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 170, 100));
    expect(out.events.some((e) => e.code === 'SPEED_EXCEEDED')).toBe(false);
  });

  it('is inert for single-shot evaluateRules (needs two frames)', () => {
    const out = evaluateRules(LIMITED_DEF, corrected(angleFrame(LIMITED_DEF, 170, 0)));
    expect(out.events.some((e) => e.code === 'SPEED_EXCEEDED')).toBe(false);
  });
});

describe('RuleEngine — keep_straight', () => {
  it('warns when the secondary joint bends past tolerance', () => {
    const engine = new RuleEngine(KEEP_STRAIGHT_DEF);
    const out = evalFrame(engine, withSecondaryAngle(KEEP_STRAIGHT_DEF, 140, 0));
    expect(out.safeToContinue).toBe(true); // form warnings are not critical
    expect(out.events.some((e) => e.code === 'SECONDARY_JOINT_OFF')).toBe(true);
    expect(out.events.find((e) => e.code === 'SECONDARY_JOINT_OFF')).toMatchObject({
      type: 'form',
      severity: 'warning',
      messageKey: 'feedback.form.keep_straight',
    });
  });

  it('accepts a straight secondary joint', () => {
    const engine = new RuleEngine(KEEP_STRAIGHT_DEF);
    const out = evalFrame(engine, withSecondaryAngle(KEEP_STRAIGHT_DEF, 172, 0));
    expect(out.events).toEqual([]);
  });

  it('honours a non-180 reference angle', () => {
    const def: ExerciseDefinition = {
      ...KEEP_STRAIGHT_DEF,
      id: 'test-seated-ref',
      rules: {
        ...KEEP_STRAIGHT_DEF.rules,
        keepStraightReferenceDeg: 95,
        keepStraightToleranceDeg: 15,
      },
    };
    const engine = new RuleEngine(def);
    // Secondary at 95° (within [80,110]) → clean; at 140° → violation.
    expect(evalFrame(engine, withSecondaryAngle(def, 95, 0)).events).toEqual([]);
    expect(
      evalFrame(engine, withSecondaryAngle(def, 140, 33)).events.some(
        (e) => e.code === 'SECONDARY_JOINT_OFF',
      ),
    ).toBe(true);
  });

  it('does not fire when no secondaryAngle is configured', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 120, 0));
    expect(out.events).toEqual([]);
  });
});

describe('RuleEngine — misc', () => {
  it('returns empty evaluation on degenerate (NaN) angles', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    const frame = makePoseFrame(0, {
      [LIMITED_DEF.primaryAngle.a]: makeLandmark(0.5, 0.5, 0, 1),
      [LIMITED_DEF.primaryAngle.vertex]: makeLandmark(0.5, 0.5, 0, 1),
      [LIMITED_DEF.primaryAngle.b]: makeLandmark(0.6, 0.6, 0, 1),
    });
    const out = evalFrame(engine, frame);
    expect(out.events).toEqual([]);
    expect(out.safeToContinue).toBe(true);
  });

  it('orders events most-severe first', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    evalFrame(engine, angleFrame(LIMITED_DEF, 90, 0));
    // Both a speed violation and a max violation on the same frame.
    const out = evalFrame(engine, angleFrame(LIMITED_DEF, 178, 33));
    const codes = out.events.map((e) => e.code);
    expect(codes).toContain('ANGLE_ABOVE_MAX');
    expect(codes).toContain('SPEED_EXCEEDED');
    expect(codes.indexOf('ANGLE_ABOVE_MAX')).toBeLessThan(codes.indexOf('SPEED_EXCEEDED'));
  });

  it('reset() clears active codes and speed history', () => {
    const engine = new RuleEngine(LIMITED_DEF);
    evalFrame(engine, angleFrame(LIMITED_DEF, 176, 0));
    engine.reset();
    // Still violating — but reset means it fires as a new episode.
    expect(evalFrame(engine, angleFrame(LIMITED_DEF, 176, 33)).events).toHaveLength(1);
  });
});
