/**
 * @physiomirror/exercise-engine — public surface.
 *
 * Pure TypeScript, zero runtime dependencies, no React Native imports.
 * Everything consumed by apps/* and services/* should come through here
 * (or through `@physiomirror/exercise-engine/fixtures` for test helpers).
 */

export * from './types.js';
export * from './geometry/index.js';
export * from './smoothing.js';
export * from './visibility.js';
export * from './positioning.js';
export * from './repMachine.js';
export * from './rules.js';
export * from './session.js';
export * from './exercises/index.js';
// P1: tracking gate + constraint pipeline.
export * from './gating/index.js';
export * from './constraints/index.js';
// Shared schema vocabulary (types only — no runtime zod dependency).
export type {
  Constraint,
  ConstraintInput,
  ExercisePhase,
  FaultCategory,
  FaultSeverity,
  SignalSpec,
} from '@physiomirror/exercise-schema';
// Namespaced: `signals.jointAngle(...)` etc. stay distinct from the raw
// geometry helpers of the same name.
export * as signals from './signals/index.js';
