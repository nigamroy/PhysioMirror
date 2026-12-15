import { describe, expect, it } from 'vitest';
import {
  ANKLE_PUMPS,
  CALF_RAISE,
  EXERCISE_DEFINITIONS,
  GLUTE_BRIDGE,
  GLUTE_SETS,
  HEEL_SLIDE,
  MINI_SQUAT,
  QUAD_SETS,
  SEATED_KNEE_EXTENSION,
  SHOULDER_EXTERNAL_ROTATION,
  SIDE_LYING_HIP_ABDUCTION,
  STANDING_HIP_FLEXION,
  STRAIGHT_LEG_RAISE,
  WALL_SQUAT,
} from '../src/exercises/index.js';

/** Definitions scored by the camera (constraint path) — not guided timers. */
const SCORED_DEFS = EXERCISE_DEFINITIONS.filter((d) => d.guided !== true);
const GUIDED_DEFS = EXERCISE_DEFINITIONS.filter((d) => d.guided === true);

describe('exercise catalogue', () => {
  it('contains the Phase-4 catalog: 10 camera-scored + 3 guided', () => {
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
    expect(SCORED_DEFS).toHaveLength(10);
    expect(GUIDED_DEFS).toHaveLength(3);
  });

  it('every definition is clinician-gated and well-formed', () => {
    for (const def of EXERCISE_DEFINITIONS) {
      expect(def.requiresClinicianReview).toBe(true);
      expect(def.displayNameKey).toMatch(/^exercise\./);
      // Required landmarks must cover the tracked joints.
      for (const i of [def.primaryAngle.a, def.primaryAngle.vertex, def.primaryAngle.b]) {
        expect(def.requiredLandmarks).toContain(i);
      }
      if (def.secondaryAngle !== undefined) {
        for (const i of [def.secondaryAngle.a, def.secondaryAngle.vertex, def.secondaryAngle.b]) {
          expect(def.requiredLandmarks).toContain(i);
        }
      }
    }
  });

  it('every scored definition has a sane rep band in signal units', () => {
    for (const def of SCORED_DEFS) {
      const { restAngleDeg, targetAngleDeg } = def.rules;
      expect(restAngleDeg).toBeDefined();
      expect(targetAngleDeg).toBeDefined();
      // Angle-driven reps move ≥20°; torso-normalized offset signals move
      // by a smaller but still excursion-sized amount.
      const minExcursion =
        def.primarySignal === undefined || def.primarySignal.kind === 'angle' ? 20 : 0.05;
      expect(Math.abs((targetAngleDeg ?? 0) - (restAngleDeg ?? 0))).toBeGreaterThan(minExcursion);
    }
  });

  it('every scored definition runs the constraint path', () => {
    for (const def of SCORED_DEFS) {
      expect(def.constraints?.length).toBeGreaterThan(0);
      expect(def.increasing).toBeDefined();
      expect(def.trackingConfidence).toBeGreaterThan(0);
    }
  });

  it('camera views match the designed orientation', () => {
    const views = Object.fromEntries(SCORED_DEFS.map((d) => [d.id, d.cameraView]));
    expect(views).toEqual({
      seated_knee_extension: 'side',
      heel_slide: 'side',
      straight_leg_raise: 'side',
      mini_squat: 'side',
      glute_bridge: 'side',
      side_lying_hip_abduction: 'side',
      wall_squat: 'side',
      standing_hip_flexion: 'front',
      calf_raise: 'front',
      shoulder_external_rotation: 'front',
    });
  });

  it('clinicalOnly flags the wellness-safe subset for self-serve users', () => {
    // Wellness-safe (D6): the three guided isometrics + calf raise. All
    // camera-scored post-op exercises stay clinical-only.
    const wellness = EXERCISE_DEFINITIONS.filter((d) => d.clinicalOnly === false).map((d) => d.id);
    expect(wellness.sort()).toEqual(['ankle_pumps', 'calf_raise', 'glute_sets', 'quad_sets']);
    for (const def of EXERCISE_DEFINITIONS) {
      if (!wellness.includes(def.id)) {
        expect(def.clinicalOnly).toBe(true);
      }
    }
  });

  it('guided definitions carry intervals and instructional cues, no constraints', () => {
    for (const def of GUIDED_DEFS) {
      expect(def.guided).toBe(true);
      expect(def.guidedWorkSec).toBeGreaterThan(0);
      expect(def.guidedRestSec).toBeGreaterThanOrEqual(0);
      expect(def.rules.repTargetCount).toBeGreaterThan(0);
      expect(def.cues?.length).toBeGreaterThan(0);
      expect(def.constraints).toBeUndefined();
      expect(def.primarySignal).toBeUndefined();
      // The camera never scores a guided exercise — no tracking gate needed.
      expect(def.trackingConfidence).toBeUndefined();
    }
    expect(QUAD_SETS.guidedWorkSec).toBe(10);
    expect(ANKLE_PUMPS.guidedWorkSec).toBe(30);
    expect(GLUTE_SETS.guidedWorkSec).toBe(10);
  });

  it('seated knee extension holds at target and caps hyperextension', () => {
    expect(SEATED_KNEE_EXTENSION.rules.holdMs).toBe(2000);
    expect(SEATED_KNEE_EXTENSION.rules.maxAngleDeg).toBe(175);
  });

  it('heel slide flexes toward a sub-180 target with a hip-stability rule', () => {
    expect(HEEL_SLIDE.rules.targetAngleDeg).toBeLessThan(HEEL_SLIDE.rules.restAngleDeg ?? 180);
    expect(HEEL_SLIDE.secondaryAngle).toBeDefined();
    expect(HEEL_SLIDE.rules.minAngleDeg).toBe(85);
  });

  it('straight leg raise keeps the knee straight via keep_straight', () => {
    expect(STRAIGHT_LEG_RAISE.rules.keepStraightToleranceDeg).toBe(15);
    expect(STRAIGHT_LEG_RAISE.secondaryAngle).toBeDefined();
    expect(STRAIGHT_LEG_RAISE.rules.targetAngleDeg).toBe(140);
  });

  it('mini squat uses angle_min as a depth limit', () => {
    expect(MINI_SQUAT.rules.minAngleDeg).toBe(125);
    expect(MINI_SQUAT.rules.targetAngleDeg).toBe(145);
    expect(MINI_SQUAT.rules.restAngleDeg).toBe(170);
  });

  it('wall squat descends into the hold band (increasing: false)', () => {
    expect(WALL_SQUAT.increasing).toBe(false);
    expect(WALL_SQUAT.rules.targetAngleDeg).toBeLessThan(WALL_SQUAT.rules.restAngleDeg ?? 180);
    expect(WALL_SQUAT.rules.minAngleDeg).toBe(95);
    expect(WALL_SQUAT.rules.holdMs).toBe(5000);
  });

  it('glute bridge and side-lying abduction score hip extension/abduction', () => {
    expect(GLUTE_BRIDGE.increasing).toBe(true);
    expect(GLUTE_BRIDGE.primarySignal?.kind).toBe('angle');
    expect(SIDE_LYING_HIP_ABDUCTION.increasing).toBe(false);
    expect(SIDE_LYING_HIP_ABDUCTION.rules.targetAngleDeg).toBeLessThan(
      SIDE_LYING_HIP_ABDUCTION.rules.restAngleDeg ?? 180,
    );
  });

  it('offset-signal exercises use torso-normalized deltas', () => {
    expect(STANDING_HIP_FLEXION.primarySignal?.kind).toBe('deltaY');
    expect(CALF_RAISE.primarySignal?.kind).toBe('deltaY');
    // Shoulder ER is ratio-based per the plan: a torso-normalized
    // displacement, not a joint angle.
    expect(SHOULDER_EXTERNAL_ROTATION.primarySignal?.kind).toBe('deltaX');
  });
});
