/**
 * Noise-floor measurement — Sanchalan P2-T1.
 *
 * Pure statistics over a recorded stationary-subject {@link PoseFrame}
 * sequence: per-landmark mean visibility, positional std-dev expressed in
 * torso-length units, per-joint angle jitter (in degrees) for every joint
 * the exercise definitions use, capture dropout %, and viability verdicts
 * for the noise-floor-gated "subtle" exercises (calf_raise / heel_lift —
 * a ~0.11 torso-length signal that only survives if resting heel jitter
 * stays under ~0.03 torso-lengths).
 *
 * All math runs on the raw normalized coordinates the pipeline actually
 * delivers (PoseFrames carry no aspect-ratio stamp yet), so the numbers
 * describe the signal the engine sees today.
 *
 * No React Native / DOM imports — jest-testable and source-agnostic.
 */

import {
  BLAZEPOSE,
  BLAZEPOSE_LANDMARK_COUNT,
  DEFAULT_VISIBILITY_THRESHOLD,
  EXERCISE_DEFINITIONS,
  type AngleSpec,
  type Landmark,
  type PoseFrame,
} from '@physiomirror/exercise-engine';

/**
 * Inter-frame silence longer than this counts as capture dropout. Matches
 * the engine's ~500 ms frame-gap budget (see MediaPipeLiveSource docs).
 */
export const DROPOUT_GAP_MS = 500;

/** Index → name lookup for the 33 BlazePose landmarks. */
export const LANDMARK_NAMES: readonly string[] = (() => {
  const names = Array.from({ length: BLAZEPOSE_LANDMARK_COUNT }, (_, i) => `LANDMARK_${i}`);
  for (const [name, index] of Object.entries(BLAZEPOSE)) {
    names[index] = name;
  }
  return names;
})();

/** A noise-floor-gated exercise: viable only while resting jitter is small
 * relative to the signal it must detect. */
export interface SubtleExerciseGate {
  exerciseId: string;
  /** Landmarks whose resting jitter gates the exercise. */
  landmarkIndices: readonly number[];
  /** Expected movement amplitude in torso-lengths (informational). */
  signalTorsoLengths: number;
  /** Resting-jitter ceiling in torso-lengths; above it → guided-only. */
  maxJitterTorsoLengths: number;
}

/**
 * Subtle exercises pending noise-floor gating (Sanchalan exercise catalog).
 * A heel raise moves the heel ~0.11 torso-lengths; if resting heel jitter
 * exceeds ~0.03 torso-lengths the signal drowns and the exercise must run
 * guided/timer-only.
 */
export const SUBTLE_EXERCISE_GATES: readonly SubtleExerciseGate[] = [
  {
    exerciseId: 'calf_raise',
    landmarkIndices: [BLAZEPOSE.LEFT_HEEL, BLAZEPOSE.RIGHT_HEEL],
    signalTorsoLengths: 0.11,
    maxJitterTorsoLengths: 0.03,
  },
  {
    exerciseId: 'heel_lift',
    landmarkIndices: [BLAZEPOSE.LEFT_HEEL, BLAZEPOSE.RIGHT_HEEL],
    signalTorsoLengths: 0.11,
    maxJitterTorsoLengths: 0.03,
  },
];

export interface LandmarkNoiseStats {
  index: number;
  name: string;
  /** Frames where this landmark passed the visibility gate AND a torso
   * length could be computed for the frame. */
  sampleCount: number;
  /** Mean detector confidence across all captured frames. */
  meanVisibility: number;
  /** Radial positional std-dev in torso-length units (null if < 2 samples). */
  stddevTorso: number | null;
  stddevXTorso: number | null;
  stddevYTorso: number | null;
}

export interface JointJitterStats {
  exerciseId: string;
  role: 'primary' | 'secondary';
  vertex: number;
  vertexName: string;
  /** Frames where all three landmarks passed the visibility gate. */
  sampleCount: number;
  /** Std-dev of the joint angle across samples, in degrees (null if < 2). */
  stddevDeg: number | null;
}

export type SubtleVerdict = 'viable' | 'guided_only' | 'insufficient_data';

export interface SubtleExerciseVerdict {
  exerciseId: string;
  verdict: SubtleVerdict;
  /** Worst resting jitter across the gating landmarks, in torso-lengths. */
  jitterTorso: number | null;
  maxJitterTorsoLengths: number;
  signalTorsoLengths: number;
}

export interface NoiseFloorReport {
  capturedAtMs: number;
  /** Capture window in ms (option-provided, else the frame span). */
  durationMs: number;
  frameCount: number;
  /** Percent of the capture window with no usable frames (>500 ms gaps,
   * plus leading/trailing silence when startedAtMs/durationMs are given). */
  dropoutPct: number;
  visibilityThreshold: number;
  /** BlazePose model variant used for the capture (informational). */
  modelVariant: string | null;
  landmarks: LandmarkNoiseStats[];
  joints: JointJitterStats[];
  verdicts: SubtleExerciseVerdict[];
}

export interface NoiseFloorOptions {
  /** Minimum landmark confidence to count as a valid sample. */
  visibilityThreshold?: number;
  /** Wall-clock capture start, in the same ms epoch as frame timestamps. */
  startedAtMs?: number;
  /** Intended capture window; defaults to the frame timestamp span. */
  durationMs?: number;
  modelVariant?: string;
  /** Subtle-exercise gates to evaluate; defaults to {@link SUBTLE_EXERCISE_GATES}. */
  gates?: readonly SubtleExerciseGate[];
}

function distance2d(a: Landmark, b: Landmark): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Interior angle at `vertex` in degrees, [0, 180] — identical math to the
 * engine's `jointAngle`, vendored here so this harness stays decoupled
 * from the in-flight geometry refactor in packages/exercise-engine.
 */
function interiorAngleDeg(
  a: Pick<Landmark, 'x' | 'y'>,
  vertex: Pick<Landmark, 'x' | 'y'>,
  b: Pick<Landmark, 'x' | 'y'>,
): number {
  const v1x = a.x - vertex.x;
  const v1y = a.y - vertex.y;
  const v2x = b.x - vertex.x;
  const v2y = b.y - vertex.y;
  if ((v1x === 0 && v1y === 0) || (v2x === 0 && v2y === 0)) return NaN;
  const dot = v1x * v2x + v1y * v2y;
  const cross = v1x * v2y - v1y * v2x;
  return Math.atan2(Math.abs(cross), dot) * (180 / Math.PI);
}

/**
 * Torso length for one frame: mean of shoulder→hip distances
 * (BlazePose 11–23 and 12–24), gated on visibility. Returns null when
 * neither side is visible — the frame then can't contribute normalized
 * positions (P0-T2 semantics, kept local so the engine stays untouched).
 */
export function torsoLength(
  frame: PoseFrame,
  threshold: number = DEFAULT_VISIBILITY_THRESHOLD,
): number | null {
  const sides: number[] = [];
  for (const [shoulder, hip] of [
    [BLAZEPOSE.LEFT_SHOULDER, BLAZEPOSE.LEFT_HIP],
    [BLAZEPOSE.RIGHT_SHOULDER, BLAZEPOSE.RIGHT_HIP],
  ] as const) {
    const s = frame.landmarks[shoulder];
    const h = frame.landmarks[hip];
    if (s.visibility >= threshold && h.visibility >= threshold) {
      sides.push(distance2d(s, h));
    }
  }
  return sides.length > 0 ? (sides[0] + (sides[1] ?? 0)) / sides.length : null;
}

/** Population std-dev (RMS deviation from the mean); null below 2 samples. */
function stddev(values: number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((acc, v) => acc + (v - mean) * (v - mean), 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Percent of the capture window with no usable pose data: inter-frame gaps
 * beyond {@link DROPOUT_GAP_MS} (each gap contributes its excess over the
 * median interval), plus leading/trailing silence when the caller supplies
 * the true capture window. 100 when no frames were captured at all — a
 * no-person recording is, by definition, fully dropped out.
 */
function computeDropoutPct(
  frames: readonly PoseFrame[],
  startedAtMs?: number,
  durationMs?: number,
): number {
  if (frames.length === 0) return 100;
  const first = frames[0].timestampMs;
  const last = frames[frames.length - 1].timestampMs;
  const startMs = startedAtMs ?? first;
  const endMs =
    startedAtMs !== undefined && durationMs !== undefined ? startedAtMs + durationMs : last;
  const windowMs = Math.max(1, endMs - startMs);

  const intervals: number[] = [];
  for (let i = 1; i < frames.length; i++) {
    intervals.push(frames[i].timestampMs - frames[i - 1].timestampMs);
  }
  const sorted = [...intervals].sort((a, b) => a - b);
  const medianDt = sorted.length > 0 ? sorted[Math.floor(sorted.length / 2)] : 0;

  let missingMs = 0;
  for (const dt of intervals) {
    if (dt > DROPOUT_GAP_MS) missingMs += dt - medianDt;
  }
  const leading = first - startMs;
  if (leading > DROPOUT_GAP_MS) missingMs += leading;
  const trailing = endMs - last;
  if (trailing > DROPOUT_GAP_MS) missingMs += trailing;

  return Math.min(100, Math.max(0, (missingMs / windowMs) * 100));
}

/**
 * Analyze a stationary-subject capture. `frames` are the PoseFrames the
 * source delivered during the recording window (already restricted to
 * full 33-landmark detections by the live source).
 */
export function analyzeNoiseFloor(
  frames: readonly PoseFrame[],
  opts: NoiseFloorOptions = {},
): NoiseFloorReport {
  const threshold = opts.visibilityThreshold ?? DEFAULT_VISIBILITY_THRESHOLD;
  const gates = opts.gates ?? SUBTLE_EXERCISE_GATES;

  // Torso length per frame — positions are normalized per frame so slow
  // sway toward/away from the camera doesn't masquerade as landmark jitter.
  const torsos = frames.map((f) => torsoLength(f, threshold));

  const landmarks: LandmarkNoiseStats[] = [];
  for (let i = 0; i < BLAZEPOSE_LANDMARK_COUNT; i++) {
    let visibilitySum = 0;
    const xs: number[] = [];
    const ys: number[] = [];
    for (let f = 0; f < frames.length; f++) {
      const lm = frames[f].landmarks[i];
      visibilitySum += lm.visibility;
      const torso = torsos[f];
      if (lm.visibility >= threshold && torso !== null && torso > 0) {
        xs.push(lm.x / torso);
        ys.push(lm.y / torso);
      }
    }
    const sx = stddev(xs);
    const sy = stddev(ys);
    landmarks.push({
      index: i,
      name: LANDMARK_NAMES[i] ?? `LANDMARK_${i}`,
      sampleCount: xs.length,
      meanVisibility: frames.length > 0 ? visibilitySum / frames.length : 0,
      stddevTorso: sx !== null && sy !== null ? Math.hypot(sx, sy) : null,
      stddevXTorso: sx,
      stddevYTorso: sy,
    });
  }

  // Angle jitter for every joint the exercise definitions reason about.
  const joints: JointJitterStats[] = [];
  for (const def of EXERCISE_DEFINITIONS) {
    const specs: { role: 'primary' | 'secondary'; spec: AngleSpec }[] = [
      { role: 'primary', spec: def.primaryAngle },
    ];
    if (def.secondaryAngle) specs.push({ role: 'secondary', spec: def.secondaryAngle });
    for (const { role, spec } of specs) {
      const angles: number[] = [];
      for (const frame of frames) {
        const a = frame.landmarks[spec.a];
        const vertex = frame.landmarks[spec.vertex];
        const b = frame.landmarks[spec.b];
        if (
          a.visibility >= threshold &&
          vertex.visibility >= threshold &&
          b.visibility >= threshold
        ) {
          const deg = interiorAngleDeg(a, vertex, b);
          if (!Number.isNaN(deg)) angles.push(deg);
        }
      }
      joints.push({
        exerciseId: def.id,
        role,
        vertex: spec.vertex,
        vertexName: LANDMARK_NAMES[spec.vertex] ?? `LANDMARK_${spec.vertex}`,
        sampleCount: angles.length,
        stddevDeg: stddev(angles),
      });
    }
  }

  const verdicts: SubtleExerciseVerdict[] = gates.map((gate) => {
    let jitter: number | null = null;
    for (const index of gate.landmarkIndices) {
      const s = landmarks[index]?.stddevTorso;
      if (s !== null && s !== undefined) jitter = Math.max(jitter ?? 0, s);
    }
    return {
      exerciseId: gate.exerciseId,
      verdict:
        jitter === null
          ? 'insufficient_data'
          : jitter > gate.maxJitterTorsoLengths
            ? 'guided_only'
            : 'viable',
      jitterTorso: jitter,
      maxJitterTorsoLengths: gate.maxJitterTorsoLengths,
      signalTorsoLengths: gate.signalTorsoLengths,
    };
  });

  const first = frames.length > 0 ? frames[0].timestampMs : 0;
  const last = frames.length > 0 ? frames[frames.length - 1].timestampMs : 0;
  return {
    capturedAtMs: opts.startedAtMs ?? first,
    durationMs: opts.durationMs ?? Math.max(0, last - first),
    frameCount: frames.length,
    dropoutPct: computeDropoutPct(frames, opts.startedAtMs, opts.durationMs),
    visibilityThreshold: threshold,
    modelVariant: opts.modelVariant ?? null,
    landmarks,
    joints,
    verdicts,
  };
}
