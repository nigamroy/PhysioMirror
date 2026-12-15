/**
 * Synthetic landmark-fixture generator.
 *
 * Produces deterministic 33-landmark {@link PoseFrame} sequences for every
 * exercise × scenario. Bodies are schematic: landmarks are placed on a
 * plausible skeleton layout in normalized coordinates (side view, y down)
 * and the primary joint is animated piecewise-linearly so the interior
 * angle at the vertex hits exact targets.
 *
 * Pure module — no I/O. `scripts/generate-fixtures.mjs` writes the output
 * to `fixtures/landmarks/{exerciseId}/{scenario}.json`.
 */

import { EXERCISE_DEFINITIONS } from '../exercises/index.js';
import type { ExerciseDefinition, Landmark, PoseFrame, PoseLandmarks } from '../types.js';
import { BLAZEPOSE, BLAZEPOSE_LANDMARK_COUNT } from '../types.js';

export const FIXTURE_SCENARIOS = [
  'correct_reps',
  'too_shallow',
  'exceeds_max',
  'bent_secondary',
  'dropout',
  'jitter',
] as const;

export type FixtureScenario = (typeof FIXTURE_SCENARIOS)[number];

/** Machine-checkable expectations stored alongside each fixture. */
export interface FixtureExpected {
  /** Reps an {@link ExerciseSession} should count on replay. */
  repCount: number;
  /** Minimum count of `safety`-type events expected on replay. */
  minSafetyEvents: number;
  /** Minimum count of `form`-type events expected on replay. */
  minFormEvents: number;
}

/** On-disk JSON shape documented in `fixtures/README.md`. */
export interface LandmarkFixture {
  exerciseId: string;
  scenario: FixtureScenario;
  fps: number;
  expected: FixtureExpected;
  frames: PoseFrame[];
}

export interface GenerateOptions {
  /** Frames per second; default 30. */
  fps?: number;
  /** RNG seed for jitter scenarios; default derived from exercise+scenario. */
  seed?: number;
}

/* ------------------------------------------------------------------ */
/* Skeleton model                                                      */
/* ------------------------------------------------------------------ */

type P = readonly [number, number];
const DEG = Math.PI / 180;

/**
 * Place landmark `b` so that the interior angle at `vertex` between `a` and
 * `b` is exactly `interiorDeg`. `sign` picks which side of the vertex→a ray
 * the limb sweeps to.
 */
function ray(vertex: P, a: P, interiorDeg: number, len: number, sign: 1 | -1): P {
  const dirA = Math.atan2(a[1] - vertex[1], a[0] - vertex[0]);
  const d = dirA + sign * interiorDeg * DEG;
  return [vertex[0] + len * Math.cos(d), vertex[1] + len * Math.sin(d)];
}

const BASE_VISIBILITY = 0.95;
const FILLER_VISIBILITY = 0.9;

/** Assemble a 33-landmark set from named points; unspecified indices are parked at frame centre. */
function assemble(points: Record<number, P>): PoseLandmarks {
  return Array.from({ length: BLAZEPOSE_LANDMARK_COUNT }, (_, i) => {
    const p = points[i];
    const landmark: Landmark =
      p === undefined
        ? { x: 0.5, y: 0.5, z: 0, visibility: FILLER_VISIBILITY }
        : { x: p[0], y: p[1], z: 0, visibility: BASE_VISIBILITY };
    return landmark;
  }) as PoseLandmarks;
}

/**
 * Seated base, side view, facing +x. `theta` is the interior knee angle;
 * `bend` leans the trunk back (trips the hip keep-straight rule).
 */
function seatedPose(theta: number, bend: boolean): PoseLandmarks {
  const shoulderL: P = bend ? [0.28, 0.28] : [0.44, 0.28];
  const hipL: P = [0.45, 0.55];
  const hipR: P = [0.47, 0.55];
  const kneeL: P = [0.7, 0.56];
  const kneeR: P = [0.72, 0.57];
  const ankleL = ray(kneeL, hipL, theta, 0.22, -1);
  const ankleR = ray(kneeR, hipR, theta, 0.22, -1);
  return assemble({
    [BLAZEPOSE.NOSE]: [0.42, 0.13],
    [BLAZEPOSE.LEFT_EYE_INNER]: [0.4, 0.11],
    [BLAZEPOSE.LEFT_EYE]: [0.405, 0.11],
    [BLAZEPOSE.LEFT_EYE_OUTER]: [0.41, 0.11],
    [BLAZEPOSE.RIGHT_EYE_INNER]: [0.43, 0.11],
    [BLAZEPOSE.RIGHT_EYE]: [0.435, 0.11],
    [BLAZEPOSE.RIGHT_EYE_OUTER]: [0.44, 0.11],
    [BLAZEPOSE.LEFT_EAR]: [0.45, 0.13],
    [BLAZEPOSE.RIGHT_EAR]: [0.47, 0.13],
    [BLAZEPOSE.MOUTH_LEFT]: [0.41, 0.16],
    [BLAZEPOSE.MOUTH_RIGHT]: [0.43, 0.16],
    [BLAZEPOSE.LEFT_SHOULDER]: shoulderL,
    [BLAZEPOSE.RIGHT_SHOULDER]: bend ? [0.3, 0.28] : [0.46, 0.28],
    [BLAZEPOSE.LEFT_ELBOW]: [0.43, 0.42],
    [BLAZEPOSE.RIGHT_ELBOW]: [0.45, 0.42],
    [BLAZEPOSE.LEFT_WRIST]: [0.52, 0.52],
    [BLAZEPOSE.RIGHT_WRIST]: [0.54, 0.52],
    [BLAZEPOSE.LEFT_PINKY]: [0.53, 0.53],
    [BLAZEPOSE.RIGHT_PINKY]: [0.55, 0.53],
    [BLAZEPOSE.LEFT_INDEX]: [0.54, 0.54],
    [BLAZEPOSE.RIGHT_INDEX]: [0.56, 0.54],
    [BLAZEPOSE.LEFT_THUMB]: [0.53, 0.55],
    [BLAZEPOSE.RIGHT_THUMB]: [0.55, 0.55],
    [BLAZEPOSE.LEFT_HIP]: hipL,
    [BLAZEPOSE.RIGHT_HIP]: hipR,
    [BLAZEPOSE.LEFT_KNEE]: kneeL,
    [BLAZEPOSE.RIGHT_KNEE]: kneeR,
    [BLAZEPOSE.LEFT_ANKLE]: ankleL,
    [BLAZEPOSE.RIGHT_ANKLE]: ankleR,
    [BLAZEPOSE.LEFT_HEEL]: [ankleL[0] - 0.03, ankleL[1] + 0.02],
    [BLAZEPOSE.RIGHT_HEEL]: [ankleR[0] - 0.03, ankleR[1] + 0.02],
    [BLAZEPOSE.LEFT_FOOT_INDEX]: [ankleL[0] + 0.05, ankleL[1] + 0.01],
    [BLAZEPOSE.RIGHT_FOOT_INDEX]: [ankleR[0] + 0.05, ankleR[1] + 0.01],
  });
}

/**
 * Supine base, side view, head at −x. Used by heel_slide (knee fixed, ankle
 * on the ray) and straight_leg_raise (knee+ankle on the hip ray).
 */
function supineBase(): Record<number, P> {
  return {
    [BLAZEPOSE.NOSE]: [0.05, 0.48],
    [BLAZEPOSE.LEFT_EYE_INNER]: [0.045, 0.47],
    [BLAZEPOSE.LEFT_EYE]: [0.05, 0.47],
    [BLAZEPOSE.LEFT_EYE_OUTER]: [0.055, 0.47],
    [BLAZEPOSE.RIGHT_EYE_INNER]: [0.065, 0.47],
    [BLAZEPOSE.RIGHT_EYE]: [0.07, 0.47],
    [BLAZEPOSE.RIGHT_EYE_OUTER]: [0.075, 0.47],
    [BLAZEPOSE.LEFT_EAR]: [0.075, 0.49],
    [BLAZEPOSE.RIGHT_EAR]: [0.095, 0.49],
    [BLAZEPOSE.MOUTH_LEFT]: [0.04, 0.51],
    [BLAZEPOSE.MOUTH_RIGHT]: [0.06, 0.51],
    [BLAZEPOSE.LEFT_SHOULDER]: [0.14, 0.55],
    [BLAZEPOSE.RIGHT_SHOULDER]: [0.16, 0.57],
    [BLAZEPOSE.LEFT_ELBOW]: [0.22, 0.57],
    [BLAZEPOSE.RIGHT_ELBOW]: [0.24, 0.59],
    [BLAZEPOSE.LEFT_WRIST]: [0.3, 0.59],
    [BLAZEPOSE.RIGHT_WRIST]: [0.32, 0.61],
    [BLAZEPOSE.LEFT_PINKY]: [0.31, 0.6],
    [BLAZEPOSE.RIGHT_PINKY]: [0.33, 0.62],
    [BLAZEPOSE.LEFT_INDEX]: [0.31, 0.61],
    [BLAZEPOSE.RIGHT_INDEX]: [0.33, 0.63],
    [BLAZEPOSE.LEFT_THUMB]: [0.3, 0.61],
    [BLAZEPOSE.RIGHT_THUMB]: [0.32, 0.63],
    [BLAZEPOSE.LEFT_HIP]: [0.34, 0.6],
    [BLAZEPOSE.RIGHT_HIP]: [0.36, 0.62],
    [BLAZEPOSE.RIGHT_KNEE]: [0.61, 0.65],
    [BLAZEPOSE.RIGHT_ANKLE]: [0.87, 0.67],
    [BLAZEPOSE.RIGHT_HEEL]: [0.88, 0.7],
    [BLAZEPOSE.RIGHT_FOOT_INDEX]: [0.89, 0.72],
  };
}

/** Heel slide: hip/knee fixed supine; ankle slides along the shin ray. `bend` hikes the shoulder (hip flexes). */
function heelSlidePose(theta: number, bend: boolean): PoseLandmarks {
  const points = supineBase();
  const kneeL: P = [0.6, 0.62];
  const hipL = points[BLAZEPOSE.LEFT_HIP];
  const ankleL = ray(kneeL, hipL, theta, 0.25, -1);
  points[BLAZEPOSE.LEFT_KNEE] = kneeL;
  points[BLAZEPOSE.LEFT_ANKLE] = ankleL;
  points[BLAZEPOSE.LEFT_HEEL] = [ankleL[0] - 0.01, ankleL[1] + 0.03];
  points[BLAZEPOSE.LEFT_FOOT_INDEX] = [ankleL[0] + 0.02, ankleL[1] + 0.04];
  if (bend) {
    points[BLAZEPOSE.LEFT_SHOULDER] = [0.14, 0.42];
  }
  return assemble(points);
}

/** Straight leg raise: the whole left leg rotates about the hip. `bend` flexes the knee mid-raise. */
function straightLegRaisePose(theta: number, bend: boolean): PoseLandmarks {
  const points = supineBase();
  const hipL = points[BLAZEPOSE.LEFT_HIP];
  const shoulderL = points[BLAZEPOSE.LEFT_SHOULDER];
  const kneeL = ray(hipL, shoulderL, theta, 0.28, 1);
  // Ankle continues along the leg ray; bending offsets it by 35° (knee ~145°).
  const legDir = Math.atan2(kneeL[1] - hipL[1], kneeL[0] - hipL[0]) + (bend ? 35 * DEG : 0);
  const ankleL: P = [kneeL[0] + 0.24 * Math.cos(legDir), kneeL[1] + 0.24 * Math.sin(legDir)];
  points[BLAZEPOSE.LEFT_KNEE] = kneeL;
  points[BLAZEPOSE.LEFT_ANKLE] = ankleL;
  points[BLAZEPOSE.LEFT_HEEL] = [ankleL[0] - 0.01, ankleL[1] + 0.03];
  points[BLAZEPOSE.LEFT_FOOT_INDEX] = [ankleL[0] + 0.02, ankleL[1] + 0.04];
  return assemble(points);
}

/** Standing base, side view, facing +x. `theta` is the interior knee angle; `bend` leans the trunk forward. */
function squatPose(theta: number, bend: boolean): PoseLandmarks {
  const shoulderL: P = bend ? [0.85, 0.22] : [0.48, 0.18];
  const hipL: P = [0.5, 0.45];
  const kneeL: P = [0.5, 0.68];
  const ankleL = ray(kneeL, hipL, theta, 0.24, 1);
  return assemble({
    [BLAZEPOSE.NOSE]: [0.53, 0.06],
    [BLAZEPOSE.LEFT_EYE_INNER]: [0.5, 0.05],
    [BLAZEPOSE.LEFT_EYE]: [0.51, 0.05],
    [BLAZEPOSE.LEFT_EYE_OUTER]: [0.52, 0.05],
    [BLAZEPOSE.RIGHT_EYE_INNER]: [0.54, 0.05],
    [BLAZEPOSE.RIGHT_EYE]: [0.545, 0.05],
    [BLAZEPOSE.RIGHT_EYE_OUTER]: [0.55, 0.05],
    [BLAZEPOSE.LEFT_EAR]: [0.49, 0.07],
    [BLAZEPOSE.RIGHT_EAR]: [0.51, 0.07],
    [BLAZEPOSE.MOUTH_LEFT]: [0.52, 0.09],
    [BLAZEPOSE.MOUTH_RIGHT]: [0.54, 0.09],
    [BLAZEPOSE.LEFT_SHOULDER]: shoulderL,
    [BLAZEPOSE.RIGHT_SHOULDER]: bend ? [0.87, 0.22] : [0.5, 0.18],
    [BLAZEPOSE.LEFT_ELBOW]: [0.47, 0.31],
    [BLAZEPOSE.RIGHT_ELBOW]: [0.49, 0.31],
    [BLAZEPOSE.LEFT_WRIST]: [0.5, 0.43],
    [BLAZEPOSE.RIGHT_WRIST]: [0.52, 0.43],
    [BLAZEPOSE.LEFT_PINKY]: [0.51, 0.44],
    [BLAZEPOSE.RIGHT_PINKY]: [0.53, 0.44],
    [BLAZEPOSE.LEFT_INDEX]: [0.51, 0.45],
    [BLAZEPOSE.RIGHT_INDEX]: [0.53, 0.45],
    [BLAZEPOSE.LEFT_THUMB]: [0.5, 0.45],
    [BLAZEPOSE.RIGHT_THUMB]: [0.52, 0.45],
    [BLAZEPOSE.LEFT_HIP]: hipL,
    [BLAZEPOSE.RIGHT_HIP]: [0.52, 0.45],
    [BLAZEPOSE.LEFT_KNEE]: kneeL,
    [BLAZEPOSE.RIGHT_KNEE]: [0.52, 0.68],
    [BLAZEPOSE.LEFT_ANKLE]: ankleL,
    [BLAZEPOSE.RIGHT_ANKLE]: [0.54, 0.92],
    [BLAZEPOSE.LEFT_HEEL]: [ankleL[0] - 0.03, ankleL[1]],
    [BLAZEPOSE.RIGHT_HEEL]: [0.51, 0.92],
    [BLAZEPOSE.LEFT_FOOT_INDEX]: [ankleL[0] + 0.05, ankleL[1] + 0.01],
    [BLAZEPOSE.RIGHT_FOOT_INDEX]: [0.59, 0.93],
  });
}

type PoseBuilder = (thetaDeg: number, bend: boolean) => PoseLandmarks;

const POSE_BUILDERS: Record<string, PoseBuilder> = {
  seated_knee_extension: seatedPose,
  heel_slide: heelSlidePose,
  straight_leg_raise: straightLegRaisePose,
  mini_squat: squatPose,
};

/**
 * True when the generic scenario generator has a skeleton builder for the
 * exercise. Phase-4 definitions with non-angle primary signals (torso-
 * normalized offsets) and `guided` definitions have no builder — they are
 * covered by dedicated programmatic fixture tests instead.
 */
export function hasPoseBuilder(exerciseId: string): boolean {
  return POSE_BUILDERS[exerciseId] !== undefined;
}

/* ------------------------------------------------------------------ */
/* Trajectory                                                          */
/* ------------------------------------------------------------------ */

/** One synthesized frame's control signals. */
interface FramePlan {
  angleDeg: number;
  bend: boolean;
  drop: boolean;
}

const RAMP_MS = 1500;
const LEAD_IN_MS = 1000;
const REST_BETWEEN_REPS_MS = 800;
const DROPOUT_VISIBILITY = 0.2;

function hold(frames: FramePlan[], angle: number, ms: number, fps: number): void {
  const n = Math.round((ms * fps) / 1000);
  for (let i = 0; i < n; i++) {
    frames.push({ angleDeg: angle, bend: false, drop: false });
  }
}

function ramp(frames: FramePlan[], from: number, to: number, ms: number, fps: number): void {
  const n = Math.round((ms * fps) / 1000);
  for (let i = 0; i < n; i++) {
    frames.push({
      angleDeg: from + ((to - from) * (i + 1)) / n,
      bend: false,
      drop: false,
    });
  }
}

interface RepPlanOptions {
  /** Apply secondary-joint bend while mid-excursion. */
  bendDuring?: boolean;
  /** Drop visibility for this many ms, starting `dropAfterMs` into the rep. */
  dropAfterMs?: number;
  dropForMs?: number;
  /** Bend is applied when excursion exceeds this fraction of target range. */
  bendThresholdFrac?: number;
}

function pushRep(
  frames: FramePlan[],
  rest: number,
  peak: number,
  holdPeakMs: number,
  fps: number,
  opts: RepPlanOptions = {},
): void {
  const start = frames.length;
  ramp(frames, rest, peak, RAMP_MS, fps);
  hold(frames, peak, holdPeakMs, fps);
  ramp(frames, peak, rest, RAMP_MS, fps);
  hold(frames, rest, REST_BETWEEN_REPS_MS, fps);

  if (opts.bendDuring === true) {
    // Bend the secondary joint while clearly mid-excursion (≥40% of the way
    // to this rep's peak).
    const threshold = (opts.bendThresholdFrac ?? 0.4) * Math.abs(peak - rest);
    for (let i = start; i < frames.length; i++) {
      if (Math.abs(frames[i].angleDeg - rest) >= threshold) {
        frames[i].bend = true;
      }
    }
  }

  if (opts.dropAfterMs !== undefined && opts.dropForMs !== undefined) {
    const dropStart = start + Math.round((opts.dropAfterMs * fps) / 1000);
    const dropEnd = dropStart + Math.round((opts.dropForMs * fps) / 1000);
    for (let i = dropStart; i < Math.min(dropEnd, frames.length); i++) {
      frames[i].drop = true;
    }
  }
}

/** Deterministic PRNG (mulberry32). */
function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard-normal sample via Box–Muller. */
function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function hashSeed(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  }
  return h >>> 0;
}

/* ------------------------------------------------------------------ */
/* Scenario assembly                                                   */
/* ------------------------------------------------------------------ */

function buildPlan(
  definition: ExerciseDefinition,
  scenario: FixtureScenario,
  fps: number,
): { plan: FramePlan[]; expected: FixtureExpected } {
  const rules = definition.rules;
  const rest = rules.restAngleDeg ?? 170;
  const target = rules.targetAngleDeg ?? 160;
  const dir = target >= rest ? 1 : -1;
  const holdMs = rules.holdMs ?? 0;
  // Peak hold must cover the prescribed hold plus smoothing convergence time.
  const holdPeakMs = holdMs > 0 ? holdMs + 900 : 600;
  const correctPeak = target + dir * 3;

  // Excursion needed to leave `idle` and to enter the target zone.
  const startExcursion = rules.startExcursionDeg ?? 15;
  const enterExcursion =
    Math.abs(target - rest) - ((rules.toleranceDeg ?? 8) - (rules.hysteresisDeg ?? 4));

  const plan: FramePlan[] = [];
  hold(plan, rest, LEAD_IN_MS, fps);

  switch (scenario) {
    case 'correct_reps':
    case 'jitter': {
      for (let r = 0; r < 3; r++) {
        pushRep(plan, rest, correctPeak, holdPeakMs, fps);
      }
      return {
        plan,
        expected: { repCount: 3, minSafetyEvents: 0, minFormEvents: 0 },
      };
    }

    case 'too_shallow': {
      // Midway between "rep attempt started" and "target zone entered" — far
      // enough to count as an attempt, never enough to count as a rep.
      const shallowExcursion = startExcursion + Math.max(2, (enterExcursion - startExcursion) / 2);
      const shallowPeak = rest + dir * shallowExcursion;
      for (let r = 0; r < 3; r++) {
        pushRep(plan, rest, shallowPeak, 400, fps);
      }
      // Three attempts, three REP_INCOMPLETE cues, zero counted reps.
      return {
        plan,
        expected: { repCount: 0, minSafetyEvents: 0, minFormEvents: 3 },
      };
    }

    case 'exceeds_max': {
      const limit =
        dir > 0
          ? Math.min((rules.maxAngleDeg ?? target + 25) + 8, 179)
          : (rules.minAngleDeg ?? target - 40) - 8;
      for (let r = 0; r < 3; r++) {
        pushRep(plan, rest, limit, 400, fps);
      }
      // The excursion overshoots the safety limit and leaves the target zone
      // on the far side. Without a prescribed hold the rep still completes —
      // counted but marked `valid: false` via the violation codes. When a
      // hold is prescribed it can never finish out-of-zone, so the rep aborts.
      return {
        plan,
        expected: {
          repCount: holdMs > 0 ? 0 : 3,
          minSafetyEvents: 3,
          // Aborted reps (hold never satisfied) also emit REP_INCOMPLETE.
          minFormEvents: holdMs > 0 ? 3 : 0,
        },
      };
    }

    case 'bent_secondary': {
      for (let r = 0; r < 3; r++) {
        pushRep(plan, rest, correctPeak, holdPeakMs, fps, {
          bendDuring: true,
        });
      }
      return {
        plan,
        expected: { repCount: 3, minSafetyEvents: 0, minFormEvents: 3 },
      };
    }

    case 'dropout': {
      // First rep loses tracking mid-excursion and stays lost until the body
      // is back at rest — the attempt must not count. Then two clean reps.
      pushRep(plan, rest, correctPeak, 300, fps, {
        dropAfterMs: RAMP_MS * 0.65,
        dropForMs: RAMP_MS * 0.35 + 300 + RAMP_MS + 400,
      });
      pushRep(plan, rest, correctPeak, holdPeakMs, fps);
      pushRep(plan, rest, correctPeak, holdPeakMs, fps);
      // TRACKING_LOST + REP_INCOMPLETE are both 'form' events.
      return {
        plan,
        expected: { repCount: 2, minSafetyEvents: 0, minFormEvents: 2 },
      };
    }
  }
}

/**
 * Synthesize one fixture. Unknown exercise ids or scenarios throw — fixture
 * generation is a build-time tool, so failing loud is correct.
 */
export function generateFixture(
  exerciseId: string,
  scenario: FixtureScenario,
  options: GenerateOptions = {},
): LandmarkFixture {
  const definition = EXERCISE_DEFINITIONS.find((d) => d.id === exerciseId);
  if (definition === undefined) {
    throw new Error(`Unknown exercise id: ${exerciseId}`);
  }
  const builder = POSE_BUILDERS[exerciseId];
  if (builder === undefined) {
    throw new Error(`No skeleton builder for exercise: ${exerciseId}`);
  }
  if (!FIXTURE_SCENARIOS.includes(scenario)) {
    throw new Error(`Unknown fixture scenario: ${scenario}`);
  }

  const fps = options.fps ?? 30;
  const { plan, expected } = buildPlan(definition, scenario, fps);
  const rng = mulberry32(options.seed ?? hashSeed(`${exerciseId}:${scenario}`));
  const jitterOn = scenario === 'jitter';
  const positionSigma = 0.006;
  const visibilitySigma = 0.02;

  const frames: PoseFrame[] = plan.map((f, i) => {
    const landmarks = builder(f.angleDeg, f.bend).map((l): Landmark => {
      const { x, y, z } = l;
      let { visibility } = l;
      if (jitterOn) {
        visibility = Math.min(1, Math.max(0.7, visibility + gaussian(rng) * visibilitySigma));
      }
      return {
        x: jitterOn ? x + gaussian(rng) * positionSigma : x,
        y: jitterOn ? y + gaussian(rng) * positionSigma : y,
        z: jitterOn ? z + gaussian(rng) * positionSigma : z,
        visibility,
      };
    }) as PoseLandmarks;

    if (f.drop) {
      for (const idx of definition.requiredLandmarks) {
        landmarks[idx] = { ...landmarks[idx], visibility: DROPOUT_VISIBILITY };
      }
    }
    return { landmarks, timestampMs: Math.round((i * 1000) / fps) };
  });

  return { exerciseId, scenario, fps, expected, frames };
}

/** All fixtures for one exercise. */
export function generateExerciseFixtures(
  exerciseId: string,
  options: GenerateOptions = {},
): LandmarkFixture[] {
  return FIXTURE_SCENARIOS.map((scenario) => generateFixture(exerciseId, scenario, options));
}

/** The full fixture set: every generatable shipped exercise × every scenario. */
export function generateAllFixtures(options: GenerateOptions = {}): LandmarkFixture[] {
  return EXERCISE_DEFINITIONS.filter((d) => hasPoseBuilder(d.id)).flatMap((d) =>
    generateExerciseFixtures(d.id, options),
  );
}
