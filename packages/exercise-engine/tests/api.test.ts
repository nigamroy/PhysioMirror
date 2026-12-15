import { describe, expect, it } from 'vitest';
import {
  assessCameraPosition,
  BLAZEPOSE,
  ExerciseSession,
  evaluateRules,
  EXERCISE_DEFINITIONS,
  PositioningMonitor,
  RepStateMachine,
  REP_STATES,
} from '../src/index.js';
import type { ExerciseDefinition } from '../src/types.js';
import { angleFrame, corrected, EXT_DEF } from './helpers.js';

const DEF: ExerciseDefinition = EXT_DEF;

describe('public surface', () => {
  it('exposes the BlazePose landmark indices used by the rules', () => {
    expect(BLAZEPOSE.NOSE).toBe(0);
    expect(BLAZEPOSE.LEFT_SHOULDER).toBe(11);
    expect(BLAZEPOSE.RIGHT_SHOULDER).toBe(12);
    expect(BLAZEPOSE.LEFT_ELBOW).toBe(13);
    expect(BLAZEPOSE.RIGHT_WRIST).toBe(16);
    expect(BLAZEPOSE.LEFT_HIP).toBe(23);
    expect(BLAZEPOSE.RIGHT_HIP).toBe(24);
    expect(BLAZEPOSE.LEFT_KNEE).toBe(25);
    expect(BLAZEPOSE.RIGHT_KNEE).toBe(26);
    expect(BLAZEPOSE.LEFT_ANKLE).toBe(27);
    expect(BLAZEPOSE.RIGHT_ANKLE).toBe(28);
    expect(BLAZEPOSE.LEFT_HEEL).toBe(29);
    expect(BLAZEPOSE.RIGHT_HEEL).toBe(30);
    expect(BLAZEPOSE.LEFT_FOOT_INDEX).toBe(31);
    expect(BLAZEPOSE.RIGHT_FOOT_INDEX).toBe(32);
  });

  it('exposes the rep state union', () => {
    expect(REP_STATES).toEqual([
      'idle',
      'moving_to_target',
      'holding',
      'returning',
      'rep_complete',
    ]);
  });

  it('ships the Phase-4 catalogue of clinician-reviewed exercise definitions', () => {
    expect(EXERCISE_DEFINITIONS.map((d) => d.id)).toEqual([
      'seated_knee_extension',
      'heel_slide',
      'straight_leg_raise',
      'mini_squat',
      'glute_bridge',
      'side_lying_hip_abduction',
      'standing_hip_flexion',
      'wall_squat',
      'calf_raise',
      'shoulder_external_rotation',
      'quad_sets',
      'ankle_pumps',
      'glute_sets',
    ]);
    for (const def of EXERCISE_DEFINITIONS) {
      expect(def.requiresClinicianReview).toBe(true);
    }
  });
});

describe('Phase 1 implementations', () => {
  it('RepStateMachine ticks without throwing', () => {
    const machine = new RepStateMachine(DEF);
    expect(machine.state).toBe('idle');
    const tick = machine.update(corrected(angleFrame(DEF, 90, 0)));
    expect(tick.state).toBe('idle');
    expect(tick.angleDeg).toBeCloseTo(90);
    expect(tick.repCount).toBe(0);
  });

  it('ExerciseSession runs the pipeline end to end', () => {
    const session = new ExerciseSession(DEF, { nowMs: () => 5000 });
    session.start();
    const tick = session.handleFrame(angleFrame(DEF, 90, 0));
    expect(tick.state).toBe('idle');
    expect(tick.currentAngles.primaryDeg).toBeCloseTo(90);
    const summary = session.end();
    expect(summary.exerciseId).toBe('test-extension');
    expect(summary.startedAtMs).toBe(5000);
  });

  it('assessCameraPosition and PositioningMonitor return assessments', () => {
    const assessment = assessCameraPosition(corrected(angleFrame(DEF, 90, 0)), DEF);
    expect(assessment.ready).toBe(true);
    const monitor = new PositioningMonitor(DEF);
    const first = monitor.update(corrected(angleFrame(DEF, 90, 0)));
    expect(first.ready).toBe(false); // needs a stable 1 s window
    expect(first.instructionKey).toBe('positioning.hold_still');
  });

  it('evaluateRules returns a structured evaluation', () => {
    const result = evaluateRules(DEF, corrected(angleFrame(DEF, 90, 0)));
    expect(result.safeToContinue).toBe(true);
    expect(result.events).toEqual([]);
  });
});
