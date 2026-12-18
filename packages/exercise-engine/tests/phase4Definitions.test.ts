/**
 * Phase-4 fixture tests: one happy path (rep counted) and one fault path
 * (FaultEvent emitted) per new camera-scored definition, plus a guided-mode
 * smoke test for the timer-only isometrics.
 *
 * Frames are synthetic, authored in isotropic normalized space (square
 * geometry), 30 fps — same convention as `tests/helpers.ts`.
 */

import { describe, expect, it } from 'vitest';
import { makeLandmark, makePoseFrame } from '../src/fixtures/index.js';
import { ExerciseSession } from '../src/session.js';
import {
  ANKLE_PUMPS,
  CALF_RAISE,
  GLUTE_BRIDGE,
  GLUTE_SETS,
  QUAD_SETS,
  SHOULDER_EXTERNAL_ROTATION,
  SIDE_LYING_HIP_ABDUCTION,
  STANDING_HIP_FLEXION,
  WALL_SQUAT,
} from '../src/exercises/index.js';
import type { ExerciseDefinition, PoseFrame } from '../src/types.js';
import { BLAZEPOSE as B } from '../src/types.js';
import { FRAME_MS } from './helpers.js';

const DEG = Math.PI / 180;

type P = readonly [number, number];

function mkFrame(ts: number, points: Record<number, P>): PoseFrame {
  const overrides: Record<number, ReturnType<typeof makeLandmark>> = {};
  for (const [index, p] of Object.entries(points)) {
    overrides[Number(index)] = makeLandmark(p[0], p[1], 0, 1);
  }
  return makePoseFrame(ts, overrides);
}

const hold = <T>(value: T, n: number): T[] => Array.from({ length: n }, () => value);
const ramp = (from: number, to: number, n: number): number[] =>
  Array.from({ length: n }, (_, i) => from + ((to - from) * (i + 1)) / n);
const ramp2 = (
  from: readonly [number, number],
  to: readonly [number, number],
  n: number,
): [number, number][] =>
  Array.from({ length: n }, (_, i) => [
    from[0] + ((to[0] - from[0]) * (i + 1)) / n,
    from[1] + ((to[1] - from[1]) * (i + 1)) / n,
  ]);

function replay<T>(def: ExerciseDefinition, poses: T[], make: (p: T, ts: number) => PoseFrame) {
  const session = new ExerciseSession(def, { nowMs: () => 0 });
  const ticks = poses.map((p, i) => session.handleFrame(make(p, i * FRAME_MS)));
  return { ticks, summary: session.end() };
}

/* ------------------------------------------------------------------ */
/* Glute bridge — supine, hip lifts vertically off the mat             */
/* ------------------------------------------------------------------ */

const GB_REST_HIP_Y = 0.6; // shoulder–hip–knee ≈ 138°
const GB_TOP_HIP_Y = 0.545; // ≈ 171° — inside the 170±8 target band

function bridgeFrame(hipY: number, ts: number): PoseFrame {
  return mkFrame(ts, {
    [B.LEFT_SHOULDER]: [0.25, 0.56],
    [B.RIGHT_SHOULDER]: [0.27, 0.565],
    [B.LEFT_HIP]: [0.45, hipY],
    [B.RIGHT_HIP]: [0.47, hipY + 0.005],
    [B.LEFT_KNEE]: [0.62, 0.5],
    [B.RIGHT_KNEE]: [0.64, 0.505],
    [B.LEFT_ANKLE]: [0.72, 0.62],
    [B.RIGHT_ANKLE]: [0.74, 0.625],
  });
}

/* ------------------------------------------------------------------ */
/* Side-lying hip abduction — top leg rises about the hip              */
/* ------------------------------------------------------------------ */

function slhFrame(hipDeg: number, ts: number, rollX = 0): PoseFrame {
  const shoulder: P = [0.28, 0.55];
  const hip: P = [0.5, 0.6];
  const dirA = Math.atan2(shoulder[1] - hip[1], shoulder[0] - hip[0]);
  const legDir = dirA + hipDeg * DEG;
  const knee: P = [hip[0] + 0.3 * Math.cos(legDir) - rollX, hip[1] + 0.3 * Math.sin(legDir)];
  const ankle: P = [knee[0] + 0.25 * Math.cos(legDir), knee[1] + 0.25 * Math.sin(legDir)];
  return mkFrame(ts, {
    [B.LEFT_SHOULDER]: shoulder,
    [B.RIGHT_SHOULDER]: [0.3, 0.555],
    [B.LEFT_HIP]: hip,
    [B.RIGHT_HIP]: [0.52, 0.605],
    [B.LEFT_KNEE]: knee,
    [B.RIGHT_KNEE]: [knee[0] + 0.02, knee[1] + 0.005],
    [B.LEFT_ANKLE]: ankle,
    [B.RIGHT_ANKLE]: [ankle[0] + 0.02, ankle[1] + 0.005],
  });
}

/* ------------------------------------------------------------------ */
/* Standing hip flexion — front view, one knee rises toward hip level  */
/* ------------------------------------------------------------------ */

const SHF_REST_KNEE_Y = 0.68; // knee ~0.9 torso-lengths below the hip
const SHF_UP_KNEE_Y = 0.44; // knee at hip level

function shfFrame(kneeY: number, ts: number, hipDrop = 0): PoseFrame {
  return mkFrame(ts, {
    [B.LEFT_SHOULDER]: [0.35, 0.2],
    [B.RIGHT_SHOULDER]: [0.65, 0.2],
    [B.LEFT_HIP]: [0.38, 0.45 + hipDrop],
    [B.RIGHT_HIP]: [0.62, 0.45],
    [B.LEFT_KNEE]: [0.4, kneeY],
    [B.LEFT_ANKLE]: [0.4, kneeY + 0.2],
    [B.RIGHT_KNEE]: [0.6, 0.68],
    [B.RIGHT_ANKLE]: [0.6, 0.88],
  });
}

/* ------------------------------------------------------------------ */
/* Wall squat — side view, shin rotates about a planted ankle          */
/* ------------------------------------------------------------------ */

/** shinDeg = forward shin rotation from vertical; hipY drops as depth grows. */
function wsqFrame(pose: readonly [number, number], ts: number): PoseFrame {
  const [shinDeg, hipY] = pose;
  const knee: P = [0.55 + 0.25 * Math.sin(shinDeg * DEG), 0.9 - 0.25 * Math.cos(shinDeg * DEG)];
  return mkFrame(ts, {
    [B.LEFT_SHOULDER]: [0.48, 0.18],
    [B.RIGHT_SHOULDER]: [0.5, 0.185],
    [B.LEFT_HIP]: [0.5, hipY],
    [B.RIGHT_HIP]: [0.52, hipY + 0.005],
    [B.LEFT_KNEE]: knee,
    [B.RIGHT_KNEE]: [knee[0] + 0.02, knee[1] + 0.005],
    [B.LEFT_ANKLE]: [0.55, 0.9],
    [B.RIGHT_ANKLE]: [0.57, 0.905],
    [B.LEFT_HEEL]: [0.5, 0.905],
    [B.LEFT_FOOT_INDEX]: [0.61, 0.9],
  });
}

const WSQ_STAND: P = [0, 0.45]; // knee ≈ 166°
const WSQ_HOLD: P = [20, 0.5]; // knee ≈ 121° — inside the 122±10 band
const WSQ_DEEP: P = [33, 0.53]; // knee ≈ 98°, knees well past toes

/* ------------------------------------------------------------------ */
/* Calf raise — front view, heel rises off the floor                   */
/* ------------------------------------------------------------------ */

function crFrame(rise: number, ts: number, footShiftX = 0): PoseFrame {
  return mkFrame(ts, {
    [B.LEFT_SHOULDER]: [0.38, 0.18],
    [B.RIGHT_SHOULDER]: [0.62, 0.18],
    [B.LEFT_HIP]: [0.4, 0.45],
    [B.RIGHT_HIP]: [0.6, 0.45],
    [B.LEFT_KNEE]: [0.4, 0.68],
    [B.RIGHT_KNEE]: [0.6, 0.68],
    [B.LEFT_ANKLE]: [0.4, 0.9 - 0.5 * rise],
    [B.RIGHT_ANKLE]: [0.6, 0.9],
    [B.LEFT_HEEL]: [0.38, 0.92 - rise],
    [B.RIGHT_HEEL]: [0.58, 0.92],
    [B.LEFT_FOOT_INDEX]: [0.44 + footShiftX, 0.93],
    [B.RIGHT_FOOT_INDEX]: [0.64, 0.93],
  });
}

/* ------------------------------------------------------------------ */
/* Shoulder external rotation — front view, elbow tucked, wrist swings */
/* ------------------------------------------------------------------ */

function serFrame(wristX: number, ts: number, elbowX = 0.68): PoseFrame {
  return mkFrame(ts, {
    [B.LEFT_SHOULDER]: [0.65, 0.2],
    [B.RIGHT_SHOULDER]: [0.35, 0.2],
    [B.LEFT_HIP]: [0.62, 0.45],
    [B.RIGHT_HIP]: [0.38, 0.45],
    [B.LEFT_ELBOW]: [elbowX, 0.36],
    [B.RIGHT_ELBOW]: [0.32, 0.36],
    [B.LEFT_WRIST]: [wristX, 0.42],
    [B.RIGHT_WRIST]: [0.35, 0.42],
    [B.LEFT_KNEE]: [0.6, 0.68],
    [B.RIGHT_KNEE]: [0.4, 0.68],
    [B.LEFT_ANKLE]: [0.6, 0.9],
    [B.RIGHT_ANKLE]: [0.4, 0.9],
  });
}

/* ------------------------------------------------------------------ */
/* Tests                                                                */
/* ------------------------------------------------------------------ */

describe('Phase-4 definitions — happy path', () => {
  it('glute_bridge counts a clean rep with no faults', () => {
    const poses = [
      ...hold(GB_REST_HIP_Y, 20),
      ...ramp(GB_REST_HIP_Y, GB_TOP_HIP_Y, 20),
      ...hold(GB_TOP_HIP_Y, 120), // >3 s hold
      ...ramp(GB_TOP_HIP_Y, GB_REST_HIP_Y, 20),
      ...hold(GB_REST_HIP_Y, 15),
    ];
    const { ticks, summary } = replay(GLUTE_BRIDGE, poses, bridgeFrame);
    expect(ticks.at(-1)?.repCount).toBe(1);
    const score = ticks.find((t) => t.repScore !== undefined)?.repScore;
    expect(score?.counted).toBe(true);
    expect(score?.faultCount).toBe(0);
    expect(summary.faults).toHaveLength(0);
  });

  it('side_lying_hip_abduction counts a clean rep with no faults', () => {
    const poses = [
      ...hold(175, 20),
      ...ramp(175, 148, 20),
      ...hold(148, 90), // >2 s hold
      ...ramp(148, 175, 20),
      ...hold(175, 15),
    ];
    const { ticks, summary } = replay(SIDE_LYING_HIP_ABDUCTION, poses, (p, ts) => slhFrame(p, ts));
    expect(ticks.at(-1)?.repCount).toBe(1);
    expect(ticks.find((t) => t.repScore !== undefined)?.repScore?.counted).toBe(true);
    expect(summary.faults).toHaveLength(0);
  });

  it('standing_hip_flexion counts a clean rep with no faults', () => {
    const poses = [
      ...hold(SHF_REST_KNEE_Y, 20),
      ...ramp(SHF_REST_KNEE_Y, SHF_UP_KNEE_Y, 20),
      ...hold(SHF_UP_KNEE_Y, 50), // >1 s hold
      ...ramp(SHF_UP_KNEE_Y, SHF_REST_KNEE_Y, 20),
      ...hold(SHF_REST_KNEE_Y, 15),
    ];
    const { ticks, summary } = replay(STANDING_HIP_FLEXION, poses, (p, ts) => shfFrame(p, ts));
    expect(ticks.at(-1)?.repCount).toBe(1);
    expect(ticks.find((t) => t.repScore !== undefined)?.repScore?.counted).toBe(true);
    expect(summary.faults).toHaveLength(0);
  });

  it('wall_squat counts a clean rep descending into the hold band', () => {
    const poses = [
      ...hold(WSQ_STAND, 20),
      ...ramp2(WSQ_STAND, WSQ_HOLD, 20),
      ...hold(WSQ_HOLD, 170), // >5 s hold
      ...ramp2(WSQ_HOLD, WSQ_STAND, 20),
      ...hold(WSQ_STAND, 15),
    ];
    const { ticks, summary } = replay(WALL_SQUAT, poses, wsqFrame);
    expect(ticks.at(-1)?.repCount).toBe(1);
    const score = ticks.find((t) => t.repScore !== undefined)?.repScore;
    expect(score?.counted).toBe(true);
    expect(score?.faultCount).toBe(0);
    expect(summary.faults).toHaveLength(0);
  });

  it('calf_raise counts a clean rep with no faults', () => {
    const poses = [
      ...hold(0, 20),
      ...ramp(0, 0.05, 20),
      ...hold(0.05, 70), // >1.5 s hold
      ...ramp(0.05, 0, 20),
      ...hold(0, 15),
    ];
    const { ticks, summary } = replay(CALF_RAISE, poses, (p, ts) => crFrame(p, ts));
    expect(ticks.at(-1)?.repCount).toBe(1);
    expect(ticks.find((t) => t.repScore !== undefined)?.repScore?.counted).toBe(true);
    expect(summary.faults).toHaveLength(0);
  });

  it('shoulder_external_rotation counts a clean rep with no faults', () => {
    const poses = [
      ...hold(0.65, 20),
      ...ramp(0.65, 0.735, 20),
      ...hold(0.735, 70), // >1.5 s hold
      ...ramp(0.735, 0.65, 20),
      ...hold(0.65, 15),
    ];
    const { ticks, summary } = replay(SHOULDER_EXTERNAL_ROTATION, poses, (p, ts) =>
      serFrame(p, ts),
    );
    expect(ticks.at(-1)?.repCount).toBe(1);
    expect(ticks.find((t) => t.repScore !== undefined)?.repScore?.counted).toBe(true);
    expect(summary.faults).toHaveLength(0);
  });
});

describe('Phase-4 definitions — fault path', () => {
  it('glute_bridge: hip pushed past the line emits gb_arch and the rep does not count', () => {
    // Hip rises above the shoulder–knee line (lumbar arch) — the angle wraps
    // back below the target band, so the hold never satisfies.
    const poses = [
      ...hold(GB_REST_HIP_Y, 20),
      ...ramp(GB_REST_HIP_Y, 0.47, 20),
      ...hold(0.47, 40),
      ...ramp(0.47, GB_REST_HIP_Y, 20),
      ...hold(GB_REST_HIP_Y, 15),
    ];
    const { ticks, summary } = replay(GLUTE_BRIDGE, poses, bridgeFrame);
    expect(ticks.at(-1)?.repCount).toBe(0);
    expect(summary.faults?.some((f) => f.constraintId === 'gb_arch')).toBe(true);
  });

  it('side_lying_hip_abduction: leg rolled forward emits slh_roll_forward, blocks the hold', () => {
    const { ticks, summary } = replay(
      SIDE_LYING_HIP_ABDUCTION,
      [
        ...hold(175, 20),
        ...ramp(175, 148, 20),
        ...hold(148, 60),
        ...ramp(148, 175, 20),
        ...hold(175, 15),
      ],
      // rollX collapses the knee's forward x-offset while the angle stays
      // inside the band — pure compensation, not an out-of-zone rep.
      (p, ts) => slhFrame(p, ts, p === 148 ? 0.2 : 0),
    );
    expect(summary.faults?.some((f) => f.constraintId === 'slh_roll_forward')).toBe(true);
    expect(ticks.at(-1)?.repCount).toBe(0);
    expect(ticks.some((t) => t.events.some((e) => e.code === 'REP_INCOMPLETE'))).toBe(true);
  });

  it('standing_hip_flexion: pelvic drop emits shf_pelvic_level; rep counts with faults', () => {
    const { ticks, summary } = replay(
      STANDING_HIP_FLEXION,
      [
        ...hold(0, 20),
        ...ramp(0, 1, 20),
        ...hold(1, 15),
        ...hold(2, 30), // pelvis drops mid-hold — hold timer pauses
        ...hold(1, 50), // corrected — finishes the hold
        ...ramp(1, 0, 20),
        ...hold(0, 15),
      ],
      (mode, ts) =>
        shfFrame(mode === 0 ? SHF_REST_KNEE_Y : SHF_UP_KNEE_Y, ts, mode === 2 ? 0.025 : 0),
    );
    expect(summary.faults?.some((f) => f.constraintId === 'shf_pelvic_level')).toBe(true);
    const score = ticks.find((t) => t.repScore !== undefined)?.repScore;
    expect(score?.counted).toBe(true);
    expect(score?.faultCount).toBe(1);
    expect(score?.quality).toBeLessThan(100);
  });

  it('wall_squat: knees past toes emits wsq_knees_forward and the rep does not count', () => {
    const poses = [
      ...hold(WSQ_STAND, 20),
      ...ramp2(WSQ_STAND, WSQ_DEEP, 25),
      ...hold(WSQ_DEEP, 50),
      ...ramp2(WSQ_DEEP, WSQ_STAND, 20),
      ...hold(WSQ_STAND, 15),
    ];
    const { ticks, summary } = replay(WALL_SQUAT, poses, wsqFrame);
    expect(summary.faults?.some((f) => f.constraintId === 'wsq_knees_forward')).toBe(true);
    expect(ticks.at(-1)?.repCount).toBe(0);
  });

  it('calf_raise: targetProgress runs 0 at rest → 1 at the plan target', () => {
    const { ticks } = replay(CALF_RAISE, [...hold(0, 20), ...hold(1, 20)], (mode, ts) =>
      crFrame(mode === 0 ? 0 : 0.05, ts, -0.06),
    );
    expect(ticks[10]?.targetProgress).toBe(0);
    expect(ticks.at(-1)?.targetProgress).toBe(1);
  });

  it('calf_raise: a straight foot (heel and toe in line, front view) is not cued', () => {
    // Device test 2026-12-16: the old cr_inversion band (0.1–0.35 heel→toe x
    // offset) only passed a turned-out foot, so a correct foot pointing at
    // the camera (offset ≈ 0) was cued on every rep. footShiftX -0.06 puts
    // the toe straight in line with the heel.
    const { ticks, summary } = replay(
      CALF_RAISE,
      [...hold(0, 20), ...ramp(0, 1, 20), ...hold(1, 70), ...ramp(1, 0, 20), ...hold(0, 15)],
      (mode, ts) => crFrame(mode === 0 ? 0 : 0.05, ts, -0.06),
    );
    expect(summary.faults?.some((f) => f.constraintId === 'cr_inversion') ?? false).toBe(false);
    const score = ticks.find((t) => t.repScore !== undefined)?.repScore;
    expect(score?.counted).toBe(true);
    expect(score?.faultCount).toBe(0);
  });

  it('shoulder_external_rotation: elbow drift emits ser_elbow_drift; rep counts with faults', () => {
    const { ticks, summary } = replay(
      SHOULDER_EXTERNAL_ROTATION,
      [
        ...hold(0, 20),
        ...ramp(0, 1, 20),
        ...hold(1, 15),
        ...hold(2, 30), // elbow flares off the torso — hold timer pauses
        ...hold(1, 55), // corrected — finishes the hold
        ...ramp(1, 0, 20),
        ...hold(0, 15),
      ],
      (mode, ts) => serFrame(mode === 0 ? 0.65 : 0.735, ts, mode === 2 ? 0.75 : 0.68),
    );
    expect(summary.faults?.some((f) => f.constraintId === 'ser_elbow_drift')).toBe(true);
    const score = ticks.find((t) => t.repScore !== undefined)?.repScore;
    expect(score?.counted).toBe(true);
    expect(score?.faultCount).toBe(1);
  });
});

describe('Phase-4 definitions — guided mode', () => {
  for (const def of [QUAD_SETS, ANKLE_PUMPS, GLUTE_SETS]) {
    it(`${def.id}: timer ticks with no reps, faults, or phases`, () => {
      const session = new ExerciseSession(def, { nowMs: () => 0 });
      const ticks = Array.from({ length: 30 }, (_, i) =>
        session.handleFrame(makePoseFrame(i * FRAME_MS)),
      );
      for (const tick of ticks) {
        expect(tick.phase).toBe('guided');
        expect(tick.state).toBe('idle');
        expect(tick.repCount).toBe(0);
        expect(tick.faults ?? []).toHaveLength(0);
        expect(tick.cue ?? null).toBeNull();
        expect(tick.repScore).toBeUndefined();
      }
      const summary = session.end();
      expect(summary.completedReps).toBe(0);
      expect(summary.aborted).toBe(false);
      expect(summary.faults).toHaveLength(0);
      expect(summary.repScores).toHaveLength(0);
    });
  }
});
