/**
 * Compile a schema {@link SignalSpec} into an engine {@link Signal}. This is
 * the single bridge between authored constraint data and the P0-T3 signal
 * primitives — every signal still gates its landmarks and returns
 * `{ unavailable }` rather than NaN.
 */

import type { SignalSpec } from '@physiomirror/exercise-schema';
import {
  ratio as ratioSignal,
  jointAngle,
  normDeltaX,
  normDeltaY,
  normDistance,
} from '../signals/index.js';
import type { Signal } from '../signals/types.js';

/** `visibility` spec: the detector confidence of one landmark, in [0, 1]. */
function visibilitySignal(landmark: number): Signal {
  return (frame) => {
    const lm = frame.landmarks[landmark];
    return lm === undefined
      ? { unavailable: `landmark ${landmark} missing` }
      : { value: lm.visibility };
  };
}

export function signalFromSpec(spec: SignalSpec): Signal {
  switch (spec.kind) {
    case 'angle':
      return jointAngle(spec.a, spec.vertex, spec.b);
    case 'distance':
      return normDistance(spec.a, spec.b);
    case 'deltaX':
      return normDeltaX(spec.a, spec.b);
    case 'deltaY':
      return normDeltaY(spec.a, spec.b);
    case 'visibility':
      return visibilitySignal(spec.landmark);
    case 'ratio':
      return ratioSignal(
        normDistance(spec.numerator.a, spec.numerator.b),
        normDistance(spec.denominator.a, spec.denominator.b),
      );
  }
}
