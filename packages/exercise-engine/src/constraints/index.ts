/**
 * Phase-1 constraint & fault engine: signal compilation, the constraint
 * evaluator (dwell + hysteresis), the rep phase machine, the cue arbiter,
 * and rep scoring. Driven by `ExerciseDefinition.constraints`; definitions
 * without constraints keep the legacy rules/rep-machine path.
 */

export * from './types.js';
export * from './signalFromSpec.js';
export * from './evaluator.js';
export * from './phaseMachine.js';
export * from './cueArbiter.js';
export * from './repScorer.js';
