/**
 * @physiomirror/exercise-schema — public surface.
 *
 * Zod schemas for exercise definitions (mirroring the engine's current types)
 * and the Phase-1 constraint vocabulary from docs/SANCHALAN_PLAN.md. Shared by
 * the engine, API, and dashboard authoring UI.
 */

import { ConstrainedExerciseDefinitionSchema } from './constraint.js';
import type { ConstrainedExerciseDefinition } from './constraint.js';

export * from './definition.js';
export * from './constraint.js';

/** Thrown by {@link parseExerciseDefinition} on schema-invalid input. */
export class ExerciseDefinitionParseError extends Error {
  override readonly name = 'ExerciseDefinitionParseError';
}

/** Renders a zod issue path as `a.b[0].c`, or `(root)` when empty. */
function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) {
    return '(root)';
  }
  return path
    .map((segment) => (typeof segment === 'number' ? `[${segment}]` : `.${String(segment)}`))
    .join('')
    .replace(/^\./, '');
}

/**
 * Validates unknown JSON against {@link ConstrainedExerciseDefinitionSchema}
 * (the base definition plus the P1 constraint fields shipped definitions may
 * carry). Throws {@link ExerciseDefinitionParseError} with one
 * `path: message` line per issue — call this at load/startup time, never
 * mid-session.
 */
export function parseExerciseDefinition(json: unknown): ConstrainedExerciseDefinition {
  const result = ConstrainedExerciseDefinitionSchema.safeParse(json);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  ${formatIssuePath(issue.path)}: ${issue.message}`)
      .join('\n');
    throw new ExerciseDefinitionParseError(`Invalid exercise definition:\n${details}`);
  }
  return result.data;
}
