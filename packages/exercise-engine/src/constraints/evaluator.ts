/**
 * Constraint evaluator (P1-T4).
 *
 * Each frame, each constraint applicable to the current phase is evaluated:
 * the signal is computed, compared against `require.min`/`require.max`, and
 * driven through a three-state episode machine:
 *
 * - **in_band → breaching** when the value leaves the band; `breaching`
 *   becomes **violated** only after `dwellMs` of continuous breach
 *   (single-frame spikes never fire).
 * - **violated → in_band** only when the value re-enters the band *by
 *   `exitMargin`* — hysteresis, so a signal oscillating on the threshold
 *   stays one episode instead of a burst of faults.
 * - `unavailable` signal → the constraint is **skipped**: it neither
 *   advances dwell nor clears an open episode — never satisfied, never
 *   violated on missing data.
 *
 * A constraint whose `phases` does not include the current phase is not
 * evaluated; an episode still open when the phase stops applying closes at
 * that boundary (the fault ends with its phase).
 *
 * {@link FaultEvent}s are emitted once per episode, at close. Live state is
 * the `active` list on every evaluation.
 */

import type { ConstraintInput, ExercisePhase } from '@physiomirror/exercise-schema';
import type { CorrectedFrame } from '../geometry/frame.js';
import { signalFromSpec } from './signalFromSpec.js';
import type { ActiveFault, CompiledConstraint, FaultEvent, SignalContext } from './types.js';

/** Episode bookkeeping for one constraint — the rep scorer's input. */
export interface Episode {
  constraint: CompiledConstraint;
  phase: ExercisePhase;
  onsetTs: number;
  endTs: number | null;
  peakDeviation: number;
}

/** Per-constraint runtime state. */
interface ConstraintState {
  status: 'in_band' | 'breaching' | 'violated';
  /** Timestamp the current continuous breach began. */
  breachSinceMs: number | null;
  /** Which bound is breached while violated. */
  bound: 'min' | 'max' | null;
  episode: Episode | null;
  /** Deviation on the previous evaluated frame — drives `improving`. */
  prevDeviation: number | null;
}

export interface ConstraintEvaluation {
  /** Fault events for episodes that closed on this frame. */
  faults: FaultEvent[];
  /** Constraints currently in the violated state. */
  active: ActiveFault[];
  /** True when any active fault carries `blocksHold`. */
  holdBlocked: boolean;
}

/** Compile authored constraints once; schema defaults filled in here. */
export function compileConstraints(inputs: readonly ConstraintInput[]): CompiledConstraint[] {
  return inputs.map((c) => ({
    dwellMs: 0,
    exitMargin: 0,
    blocksHold: false,
    invalidatesRep: false,
    category: 'form',
    ...c,
    phasesSet: c.phases === undefined ? null : new Set(c.phases),
    signalFn: signalFromSpec(c.signal),
  }));
}

export class ConstraintEvaluator {
  private readonly constraints: CompiledConstraint[];
  private readonly states: ConstraintState[];
  /** Every episode ever opened, in order — the rep scorer's input. */
  private readonly episodes: Episode[] = [];

  constructor(inputs: readonly ConstraintInput[]) {
    this.constraints = compileConstraints(inputs);
    this.states = this.constraints.map(() => ({
      status: 'in_band',
      breachSinceMs: null,
      bound: null,
      episode: null,
      prevDeviation: null,
    }));
  }

  /**
   * Evaluate all phase-applicable constraints against one frame.
   * `history` is the processed frames preceding `frame`.
   */
  evaluate(
    frame: CorrectedFrame,
    history: readonly CorrectedFrame[],
    phase: ExercisePhase,
  ): ConstraintEvaluation {
    const ctx: SignalContext = { frame, history };
    const faults: FaultEvent[] = [];
    const active: ActiveFault[] = [];

    this.constraints.forEach((constraint, i) => {
      const state = this.states[i];
      if (constraint.phasesSet !== null && !constraint.phasesSet.has(phase)) {
        // Out of scope for this phase: a pending breach is forgotten and an
        // open episode closes at the phase boundary.
        if (state.status === 'breaching') {
          state.status = 'in_band';
          state.breachSinceMs = null;
        }
        if (state.episode !== null) {
          faults.push(this.closeEpisode(state, frame.timestampMs));
        }
        return;
      }

      const result = constraint.signalFn(ctx.frame, ctx.history);
      if (!('value' in result)) {
        // Skipped — never satisfied, never violated on missing data. Dwell
        // timers and open episodes simply freeze.
        state.prevDeviation = null;
        return;
      }
      const value = result.value;
      const now = frame.timestampMs;
      const deviation = this.deviation(constraint, value);
      const improving = state.prevDeviation !== null && deviation < state.prevDeviation;
      state.prevDeviation = deviation;

      switch (state.status) {
        case 'in_band': {
          if (deviation > 0) {
            state.status = 'breaching';
            state.breachSinceMs = now;
            state.bound = this.breachedBound(constraint, value);
          }
          break;
        }
        case 'breaching': {
          if (deviation === 0) {
            state.status = 'in_band';
            state.breachSinceMs = null;
            state.bound = null;
          } else if (now - (state.breachSinceMs ?? now) >= constraint.dwellMs) {
            state.status = 'violated';
            const episode: Episode = {
              constraint,
              phase,
              onsetTs: state.breachSinceMs ?? now,
              endTs: null,
              peakDeviation: deviation,
            };
            state.episode = episode;
            this.episodes.push(episode);
            active.push(this.toActiveFault(constraint, state, deviation, improving));
          }
          break;
        }
        case 'violated': {
          const episode = state.episode;
          if (episode !== null && deviation > episode.peakDeviation) {
            episode.peakDeviation = deviation;
          }
          if (this.hasExited(constraint, state, value)) {
            faults.push(this.closeEpisode(state, now));
          } else {
            active.push(this.toActiveFault(constraint, state, deviation, improving));
          }
          break;
        }
      }
    });

    return {
      faults,
      active,
      holdBlocked: active.some((f) => f.blocksHold),
    };
  }

  /**
   * Episodes overlapping `[startMs, endMs]` — both closed and still-open
   * ones (open episodes are clipped to `endMs` by the caller/scorer).
   */
  episodesOverlapping(startMs: number, endMs: number): Episode[] {
    return this.episodes.filter(
      (e) => e.onsetTs <= endMs && (e.endTs === null || e.endTs >= startMs),
    );
  }

  /** Constraint lookup for the scorer's `invalidatesRep` check. */
  constraintById(id: string): CompiledConstraint | undefined {
    return this.constraints.find((c) => c.id === id);
  }

  /**
   * Close every still-open episode at `endTs` (session end). Returns the
   * closing {@link FaultEvent}s.
   */
  flush(endTs: number): FaultEvent[] {
    const faults: FaultEvent[] = [];
    for (const state of this.states) {
      if (state.episode !== null) {
        faults.push(this.closeEpisode(state, endTs));
      }
    }
    return faults;
  }

  /** Distance outside the require band; 0 when inside. */
  private deviation(constraint: CompiledConstraint, value: number): number {
    const below = constraint.require.min !== undefined ? constraint.require.min - value : 0;
    const above = constraint.require.max !== undefined ? value - constraint.require.max : 0;
    return Math.max(below, above, 0);
  }

  private breachedBound(constraint: CompiledConstraint, value: number): 'min' | 'max' {
    if (constraint.require.min !== undefined && value < constraint.require.min) {
      return 'min';
    }
    return 'max';
  }

  /**
   * Hysteresis exit: the episode closes only once the value is back inside
   * the band shrunk by `exitMargin` on the breached side (`min + margin ≤
   * value ≤ max − margin`), so hovering at the threshold can't flap. The
   * unbreached bound is also checked — over-shooting into the opposite bound
   * keeps the episode open rather than closing and instantly reopening it.
   */
  private hasExited(
    constraint: CompiledConstraint,
    state: ConstraintState,
    value: number,
  ): boolean {
    const margin = constraint.exitMargin;
    const low =
      state.bound === 'min'
        ? (constraint.require.min ?? -Infinity) + margin
        : (constraint.require.min ?? -Infinity);
    const high =
      state.bound === 'max'
        ? (constraint.require.max ?? Infinity) - margin
        : (constraint.require.max ?? Infinity);
    return value >= low && value <= high;
  }

  private toActiveFault(
    constraint: CompiledConstraint,
    state: ConstraintState,
    deviation: number,
    improving: boolean,
  ): ActiveFault {
    return {
      constraintId: constraint.id,
      severity: constraint.severity,
      category: constraint.category,
      cueKey: constraint.cueKey,
      highlightLandmarks: constraint.highlightLandmarks ?? [],
      onsetTs: state.episode?.onsetTs ?? 0,
      deviation,
      peakDeviation: state.episode?.peakDeviation ?? deviation,
      improving,
      blocksHold: constraint.blocksHold,
      invalidatesRep: constraint.invalidatesRep,
    };
  }

  private closeEpisode(state: ConstraintState, endTs: number): FaultEvent {
    const episode = state.episode;
    if (episode === null) {
      throw new Error('closeEpisode called with no open episode');
    }
    episode.endTs = endTs;
    state.episode = null;
    state.status = 'in_band';
    state.breachSinceMs = null;
    state.bound = null;
    state.prevDeviation = null;
    return {
      constraintId: episode.constraint.id,
      severity: episode.constraint.severity,
      category: episode.constraint.category,
      phase: episode.phase,
      onsetTs: episode.onsetTs,
      endTs: episode.endTs,
      peakDeviation: episode.peakDeviation,
    };
  }
}
