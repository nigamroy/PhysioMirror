/**
 * Signal primitives (P0-T3): the vocabulary the Phase-1 constraint engine
 * composes into rules. A {@link Signal} is a pure function of the current
 * {@link CorrectedFrame} plus the frames that preceded it; it never throws,
 * never returns NaN, and never silently reports zero — when the landmarks
 * it needs fail the visibility gate it returns `{ unavailable: reason }`.
 */

import type { CorrectedFrame } from '../geometry/frame.js';

/** Successful signal reading. */
export interface SignalValue {
  readonly value: number;
}

/** The signal could not be computed for this frame; `unavailable` says why. */
export interface SignalUnavailable {
  readonly unavailable: string;
}

export type SignalResult = SignalValue | SignalUnavailable;

/**
 * A signal primitive.
 *
 * @param frame   current aspect-corrected frame
 * @param history preceding frames, oldest → newest, EXCLUDING `frame`
 */
export type Signal = (frame: CorrectedFrame, history: readonly CorrectedFrame[]) => SignalResult;

/** A signal parameterized by body side — the input to `symmetryDiff`. */
export type SidedSignal = (side: 'left' | 'right') => Signal;

/** Type guard: true when a signal could not produce a value. */
export function isUnavailable(result: SignalResult): result is SignalUnavailable {
  return 'unavailable' in result;
}
