import { describe, expect, it } from 'vitest';
import { ExerciseSession } from '../src/session.js';
import { makeLandmark } from '../src/fixtures/index.js';
import type { ExerciseDefinition } from '../src/types.js';
import { angleFrame, EXT_DEF, framesOf, holdAngles, rampAngles } from './helpers.js';

const REP = [
  ...rampAngles(90, 170, 40),
  ...holdAngles(170, 15),
  ...rampAngles(170, 90, 40),
  ...holdAngles(90, 25),
];

function runFrames(session: ExerciseSession, def: ExerciseDefinition, angles: number[]) {
  return framesOf(def, angles).map((f) => session.handleFrame(f));
}

describe('ExerciseSession', () => {
  it('runs the full pipeline and counts reps', () => {
    const session = new ExerciseSession(EXT_DEF, { nowMs: () => 0 });
    const ticks = runFrames(session, EXT_DEF, [...holdAngles(90, 30), ...REP]);
    const last = ticks.at(-1);
    expect(last?.repCount).toBe(1);
    expect(last?.goalReached).toBe(false);
    expect(ticks.some((t) => t.state === 'rep_complete')).toBe(true);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'REP_COUNT'))).toBe(true);
    // `feedback` aliases `events`.
    for (const t of ticks) {
      expect(t.feedback).toBe(t.events);
    }
  });

  it('goalReached flips when the rep target is met', () => {
    const session = new ExerciseSession(EXT_DEF, { nowMs: () => 0, targetReps: 2 });
    const ticks = runFrames(session, EXT_DEF, [...holdAngles(90, 30), ...REP, ...REP]);
    expect(ticks.at(-1)?.repCount).toBe(2);
    expect(ticks.at(-1)?.goalReached).toBe(true);
  });

  it('gates frames on visibility and emits TRACKING_LOST once per dropout', () => {
    const session = new ExerciseSession(EXT_DEF, { nowMs: () => 0 });
    const clean = framesOf(EXT_DEF, [...holdAngles(90, 30), ...rampAngles(90, 140, 40)]);
    const dropped = framesOf(EXT_DEF, [...rampAngles(140, 90, 30), ...holdAngles(90, 30)], 0);
    for (const f of dropped) {
      for (const i of EXT_DEF.requiredLandmarks) {
        f.landmarks[i] = makeLandmark(f.landmarks[i].x, f.landmarks[i].y, 0, 0.2);
      }
      f.timestampMs += clean.at(-1)?.timestampMs ?? 0;
    }
    const ticks = [
      ...clean.map((f) => session.handleFrame(f)),
      ...dropped.map((f) => session.handleFrame(f)),
    ];
    const lost = ticks.filter((t) => t.events.some((e) => e.code === 'TRACKING_LOST'));
    expect(lost).toHaveLength(1);
    expect(lost[0].events[0]).toMatchObject({
      type: 'form',
      severity: 'warning',
      messageKey: 'feedback.form.tracking_lost',
    });
    expect(session.repCount).toBe(0); // mid-rep dropout never counts
  });

  it('produces a summary with per-rep results, ROM, violations, timing', () => {
    const session = new ExerciseSession(EXT_DEF, { nowMs: () => 42_000 });
    runFrames(session, EXT_DEF, [...holdAngles(90, 30), ...REP, ...REP]);
    const summary = session.end();
    expect(summary.exerciseId).toBe('test-extension');
    expect(summary.completedReps).toBe(2);
    expect(summary.targetReps).toBe(4);
    expect(summary.aborted).toBe(true); // ended before the goal
    expect(summary.repResults).toHaveLength(2);
    expect(summary.repResults[0].peakAngleDeg).toBeGreaterThan(160);
    expect(summary.maxRomDeg).toBe(summary.peakAngleDeg);
    expect(summary.peakAngleDeg).toBeGreaterThan(160);
    expect(summary.timeInValidRangeMs).toBeGreaterThan(0);
    expect(summary.events.length).toBeGreaterThan(0);
    expect(summary.startedAtMs).toBe(42_000);
    expect(summary.endedAtMs).toBe(42_000);
  });

  it('merges clinician ruleOverrides over the definition rules', () => {
    const session = new ExerciseSession(EXT_DEF, {
      nowMs: () => 0,
      ruleOverrides: { maxAngleDeg: 120 },
    });
    expect(session.resolvedDefinition.rules.maxAngleDeg).toBe(120);
    const ticks = runFrames(session, EXT_DEF, [...holdAngles(90, 30), ...rampAngles(90, 130, 40)]);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'ANGLE_ABOVE_MAX'))).toBe(true);
    const summary = session.end();
    expect(summary.formViolationCounts.ANGLE_ABOVE_MAX).toBe(1);
  });

  it('targetReps option wins over rules.repTargetCount', () => {
    const session = new ExerciseSession(EXT_DEF, { targetReps: 1 });
    runFrames(session, EXT_DEF, [...holdAngles(90, 30), ...REP]);
    expect(session.end().targetReps).toBe(1);
    expect(session.end().aborted).toBe(false);
  });

  it('end() is idempotent and safe before any frame', () => {
    const session = new ExerciseSession(EXT_DEF, { nowMs: () => 7 });
    const s1 = session.end();
    const s2 = session.end();
    expect(s1).toBe(s2);
    expect(s1.completedReps).toBe(0);
    expect(s1.startedAtMs).toBe(7);
    expect(s1.endedAtMs).toBe(7);
    expect(s1.maxRomDeg).toBeNull();
    expect(s1.aborted).toBe(true); // 0 < targetReps
  });

  it('reports null angles while gated', () => {
    const session = new ExerciseSession(EXT_DEF, { nowMs: () => 0 });
    const bad = angleFrame(EXT_DEF, 90, 0, 0.2);
    const tick = session.handleFrame(bad);
    expect(tick.currentAngles.primaryDeg).toBeNull();
    expect(tick.currentAngles.secondaryDeg).toBeNull();
  });
});
