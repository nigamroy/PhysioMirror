/**
 * Camera-positioning checks: before a session starts, the app needs to know
 * the patient is framed correctly for the exercise's required camera view.
 *
 * {@link assessCameraPosition} inspects a single frame (required landmarks
 * present, body inside the frame, correct camera view). {@link
 * PositioningMonitor} adds the temporal requirement: every required landmark
 * must stay visible and stable for a configurable window (default 1 s)
 * before `ready` flips true.
 *
 * Guidance is emitted as i18n `instructionKey`s — never literal strings.
 */

import type { CorrectedFrame, CorrectedLandmark } from './geometry/frame.js';
import type { ExerciseDefinition } from './types.js';
import { BLAZEPOSE } from './types.js';
import { DEFAULT_VISIBILITY_THRESHOLD } from './visibility.js';

/** Why the current framing is not usable for coaching. */
export type PositioningIssue =
  | 'body_out_of_frame'
  | 'too_close'
  | 'too_far'
  | 'wrong_camera_view'
  | 'low_visibility'
  | 'not_level'
  | 'unstable';

/** Result of inspecting framing for an exercise. */
export interface PositioningAssessment {
  /** True when `issues` is empty and coaching may begin. */
  ready: boolean;
  issues: PositioningIssue[];
  /**
   * i18n key for the single most important corrective instruction, e.g.
   * `positioning.show_full_body`. Absent when `ready` is true.
   */
  instructionKey?: string;
  /** Required landmark indices currently failing the visibility gate. */
  missingLandmarks?: number[];
}

/**
 * Tunables for framing checks. Distances are in aspect-corrected normalized
 * units — x spans [0, aspect], y spans [0, 1].
 */
export interface PositioningOptions {
  /** Minimum landmark confidence; defaults to 0.6. */
  visibilityThreshold?: number;
  /**
   * A required landmark closer than this to any frame edge counts as
   * `too_close` (the patient should move back). Default 0.04.
   */
  edgeMargin?: number;
  /**
   * Bounding-box height of the required landmarks below which the body reads
   * as `too_far`. Default 0.15.
   */
  minBodySpan?: number;
  /**
   * Shoulder x-separation above which a `side`-view exercise reads as
   * front-facing (`positioning.turn_sideways`). Default 0.12.
   */
  sideViewMaxShoulderSeparation?: number;
  /**
   * Shoulder x-separation below which a `front`-view exercise reads as
   * side-facing (`positioning.face_camera`). Default 0.08.
   */
  frontViewMinShoulderSeparation?: number;
  /**
   * Shoulder y-difference above which a `front` view reads as tilted
   * (`positioning.level_shoulders`). Default 0.08.
   */
  maxShoulderTilt?: number;
  /**
   * Time (ms) all required landmarks must stay visible and stable before
   * {@link PositioningMonitor} reports `ready`. Default 1000.
   */
  stableWindowMs?: number;
  /**
   * Max allowed per-landmark drift (normalized units) across the stable
   * window before the patient counts as `unstable`. Default 0.03.
   */
  movementThreshold?: number;
}

const DEFAULTS = {
  visibilityThreshold: DEFAULT_VISIBILITY_THRESHOLD,
  edgeMargin: 0.04,
  minBodySpan: 0.15,
  sideViewMaxShoulderSeparation: 0.12,
  frontViewMinShoulderSeparation: 0.08,
  maxShoulderTilt: 0.08,
  stableWindowMs: 1000,
  movementThreshold: 0.03,
} satisfies Required<PositioningOptions>;

function resolve(options: PositioningOptions = {}): Required<PositioningOptions> {
  return { ...DEFAULTS, ...options };
}

/** Highest-priority instruction key for a set of issues. */
function instructionFor(
  issues: readonly PositioningIssue[],
  definition: ExerciseDefinition,
): string | undefined {
  if (issues.includes('body_out_of_frame') || issues.includes('low_visibility')) {
    return 'positioning.show_full_body';
  }
  if (issues.includes('too_close')) {
    return 'positioning.move_back';
  }
  if (issues.includes('too_far')) {
    return 'positioning.step_closer';
  }
  if (issues.includes('wrong_camera_view')) {
    return definition.cameraView === 'side'
      ? 'positioning.turn_sideways'
      : 'positioning.face_camera';
  }
  if (issues.includes('not_level')) {
    return 'positioning.level_shoulders';
  }
  if (issues.includes('unstable')) {
    return 'positioning.hold_still';
  }
  return undefined;
}

function lm(frame: CorrectedFrame, index: number): CorrectedLandmark | undefined {
  return frame.landmarks[index];
}

function visible(l: CorrectedLandmark | undefined, threshold: number): l is CorrectedLandmark {
  return l !== undefined && l.visibility >= threshold;
}

/**
 * Inspect a single frame against an exercise's camera requirements.
 *
 * Checks, in priority order:
 * 1. required-landmark visibility → `positioning.show_full_body`
 * 2. landmarks hugging a frame edge → `positioning.move_back`; body span too
 *    small → `positioning.step_closer`
 * 3. camera view via shoulder x-separation → `positioning.turn_sideways` /
 *    `positioning.face_camera`; shoulder tilt (front view) → `not_level`
 *
 * This is instantaneous only — use {@link PositioningMonitor} for the
 * "stable for 1 s" readiness gate.
 */
export function assessCameraPosition(
  frame: CorrectedFrame,
  definition: ExerciseDefinition,
  options: PositioningOptions = {},
): PositioningAssessment {
  const opts = resolve(options);
  const issues: PositioningIssue[] = [];

  const missingLandmarks = definition.requiredLandmarks.filter(
    (i) => !visible(lm(frame, i), opts.visibilityThreshold),
  );
  if (missingLandmarks.length > 0) {
    issues.push('body_out_of_frame');
    return {
      ready: false,
      issues,
      instructionKey: instructionFor(issues, definition),
      missingLandmarks,
    };
  }

  const required = definition.requiredLandmarks
    .map((i) => lm(frame, i))
    .filter((l): l is CorrectedLandmark => l !== undefined);

  // In corrected space the frame spans x ∈ [0, aspect], y ∈ [0, 1] — the
  // edge margin scales with the width so it stays a constant fraction.
  const width = frame.frameGeometry.aspect;
  const xMargin = opts.edgeMargin * width;
  const nearEdge = required.some(
    (l) =>
      l.x < xMargin || l.x > width - xMargin || l.y < opts.edgeMargin || l.y > 1 - opts.edgeMargin,
  );
  if (nearEdge) {
    issues.push('too_close');
  }

  if (required.length > 0) {
    const ys = required.map((l) => l.y);
    if (Math.max(...ys) - Math.min(...ys) < opts.minBodySpan) {
      issues.push('too_far');
    }
  }

  const leftShoulder = lm(frame, BLAZEPOSE.LEFT_SHOULDER);
  const rightShoulder = lm(frame, BLAZEPOSE.RIGHT_SHOULDER);
  if (
    visible(leftShoulder, opts.visibilityThreshold) &&
    visible(rightShoulder, opts.visibilityThreshold)
  ) {
    const separation = Math.abs(leftShoulder.x - rightShoulder.x);
    if (definition.cameraView === 'side' && separation > opts.sideViewMaxShoulderSeparation) {
      issues.push('wrong_camera_view');
    }
    if (definition.cameraView === 'front' && separation < opts.frontViewMinShoulderSeparation) {
      issues.push('wrong_camera_view');
    }
    if (
      definition.cameraView === 'front' &&
      Math.abs(leftShoulder.y - rightShoulder.y) > opts.maxShoulderTilt
    ) {
      issues.push('not_level');
    }
  }

  return {
    ready: issues.length === 0,
    issues,
    instructionKey: instructionFor(issues, definition),
  };
}

/**
 * Stateful tracker: `ready` only after every required landmark has been
 * visible and stable for `stableWindowMs` (default 1 s) of consecutive
 * frames. Any failing frame resets the window.
 */
export class PositioningMonitor {
  private readonly opts: Required<PositioningOptions>;
  /** Timestamp (ms) of the first frame of the current clean streak. */
  private cleanSinceMs: number | null = null;
  /** Reference positions captured at the start of the clean streak. */
  private reference: Map<number, CorrectedLandmark> = new Map();

  constructor(
    private readonly definition: ExerciseDefinition,
    options: PositioningOptions = {},
  ) {
    this.opts = resolve(options);
  }

  /** Feed one aspect-corrected frame; returns the latest assessment. */
  update(frame: CorrectedFrame): PositioningAssessment {
    const assessment = assessCameraPosition(frame, this.definition, this.opts);
    if (!assessment.ready) {
      this.cleanSinceMs = null;
      this.reference = new Map();
      return assessment;
    }

    if (this.cleanSinceMs === null) {
      this.cleanSinceMs = frame.timestampMs;
      this.reference = this.snapshot(frame);
    }

    const drift = this.maxDrift(frame);
    const stableFor = frame.timestampMs - this.cleanSinceMs;
    if (drift > this.opts.movementThreshold) {
      // The patient is still moving — restart the stability window here.
      this.cleanSinceMs = frame.timestampMs;
      this.reference = this.snapshot(frame);
      return {
        ready: false,
        issues: ['unstable'],
        instructionKey: instructionFor(['unstable'], this.definition),
      };
    }
    if (stableFor < this.opts.stableWindowMs) {
      return {
        ready: false,
        issues: ['unstable'],
        instructionKey: instructionFor(['unstable'], this.definition),
      };
    }
    return { ready: true, issues: [] };
  }

  /** Reset consecutive-good-frame tracking. */
  reset(): void {
    this.cleanSinceMs = null;
    this.reference = new Map();
  }

  private snapshot(frame: CorrectedFrame): Map<number, CorrectedLandmark> {
    const map = new Map<number, CorrectedLandmark>();
    for (const i of this.definition.requiredLandmarks) {
      const l = lm(frame, i);
      if (l !== undefined) {
        map.set(i, l);
      }
    }
    return map;
  }

  /** Largest x/y drift of any required landmark vs the window reference. */
  private maxDrift(frame: CorrectedFrame): number {
    let max = 0;
    for (const [i, ref] of this.reference) {
      const l = lm(frame, i);
      if (l === undefined) {
        continue;
      }
      const d = Math.hypot(l.x - ref.x, l.y - ref.y);
      if (d > max) {
        max = d;
      }
    }
    return max;
  }
}
