import { describe, expect, it } from 'vitest';
// Engine defs live as data in its src; import the source directly so this
// package does not depend on the engine's build output.
import { EXERCISE_DEFINITIONS, HEEL_SLIDE } from '../../exercise-engine/src/exercises/index.js';
import {
  ExerciseDefinitionParseError,
  ExerciseDefinitionSchema,
  parseExerciseDefinition,
} from '../src/index.js';

describe('parseExerciseDefinition', () => {
  it('parses every shipped engine definition (Phase-4 catalog)', () => {
    expect(EXERCISE_DEFINITIONS).toHaveLength(13);
    for (const def of EXERCISE_DEFINITIONS) {
      expect(parseExerciseDefinition(def)).toEqual(def);
    }
  });

  it('round-trips guided and delta-signal definitions through JSON', () => {
    for (const def of EXERCISE_DEFINITIONS) {
      const json = JSON.parse(JSON.stringify(def)) as unknown;
      expect(parseExerciseDefinition(json)).toEqual(def);
    }
  });

  it('round-trips a definition through JSON', () => {
    const json = JSON.parse(JSON.stringify(HEEL_SLIDE)) as unknown;
    expect(parseExerciseDefinition(json)).toEqual(HEEL_SLIDE);
  });

  it('rejects a required landmark index outside 0–32 with a readable path', () => {
    const bad = structuredClone(HEEL_SLIDE) as unknown as Record<string, unknown>;
    (bad.requiredLandmarks as number[]).push(33);
    expect(() => parseExerciseDefinition(bad)).toThrow(ExerciseDefinitionParseError);
    expect(() => parseExerciseDefinition(bad)).toThrow(/requiredLandmarks\[4\]/);
  });

  it('rejects a landmark index of 33 inside an angle spec', () => {
    const bad = structuredClone(HEEL_SLIDE) as { primaryAngle: { vertex: number } };
    bad.primaryAngle.vertex = 33;
    expect(() => parseExerciseDefinition(bad)).toThrow(/primaryAngle\.vertex/);
  });

  it('accepts an explicit clinicalOnly flag and keeps it through the parse', () => {
    const wellness = { ...structuredClone(HEEL_SLIDE), clinicalOnly: false };
    expect(parseExerciseDefinition(wellness).clinicalOnly).toBe(false);
    const clinical = { ...structuredClone(HEEL_SLIDE), clinicalOnly: true };
    expect(parseExerciseDefinition(clinical).clinicalOnly).toBe(true);
  });

  it('rejects a non-boolean clinicalOnly', () => {
    const bad = { ...structuredClone(HEEL_SLIDE), clinicalOnly: 'yes' };
    expect(() => parseExerciseDefinition(bad)).toThrow(/clinicalOnly/);
  });

  it('rejects requiresClinicianReview = false', () => {
    const bad = { ...structuredClone(HEEL_SLIDE), requiresClinicianReview: false };
    expect(() => parseExerciseDefinition(bad)).toThrow(/requiresClinicianReview/);
  });

  it('rejects non-object input at the root', () => {
    expect(() => parseExerciseDefinition('nope')).toThrow(/\(root\)/);
  });

  it('lists every issue, not just the first', () => {
    const bad = structuredClone(HEEL_SLIDE) as unknown as Record<string, unknown>;
    delete bad.id;
    delete bad.displayNameKey;
    try {
      parseExerciseDefinition(bad);
      expect.unreachable();
    } catch (error) {
      const message = (error as Error).message;
      expect(message).toContain('id');
      expect(message).toContain('displayNameKey');
    }
  });
});

describe('ExerciseDefinitionSchema', () => {
  it('keeps numeric rule extensions via the catchall index signature', () => {
    const def = structuredClone(HEEL_SLIDE) as { rules: Record<string, number> };
    def.rules.customThreshold = 42;
    const parsed = ExerciseDefinitionSchema.parse(def);
    expect(parsed.rules.customThreshold).toBe(42);
  });
});
