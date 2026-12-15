import { describe, expect, test } from '@jest/globals';

import {
  EXERCISE_IDS,
  EXERCISE_ILLUSTRATIONS,
  instructionStepKeys,
  isExerciseId,
  STEP_ILLUSTRATIONS,
} from '../src/lib/exerciseInstructions';

describe('isExerciseId', () => {
  test('accepts every seeded template key', () => {
    for (const id of EXERCISE_IDS) {
      expect(isExerciseId(id)).toBe(true);
    }
    expect(EXERCISE_IDS).toHaveLength(13);
  });

  test('rejects unknown / empty keys', () => {
    expect(isExerciseId('bicep_curl')).toBe(false);
    expect(isExerciseId('')).toBe(false);
    expect(isExerciseId(null)).toBe(false);
    expect(isExerciseId(undefined)).toBe(false);
  });
});

describe('instructionStepKeys', () => {
  test('returns five ordered instructions.* keys per exercise', () => {
    const keys = instructionStepKeys('heel_slide');
    expect(keys).toHaveLength(5);
    expect(keys[0]).toBe('instructions.heel_slide.step1');
    expect(keys[4]).toBe('instructions.heel_slide.step5');
  });

  test('every exercise resolves to its own key prefix', () => {
    for (const id of EXERCISE_IDS) {
      expect(instructionStepKeys(id).every((key) => key.startsWith(`instructions.${id}.`))).toBe(
        true,
      );
    }
  });

  test('every exercise carries five step keys', () => {
    for (const id of EXERCISE_IDS) {
      expect(instructionStepKeys(id)).toHaveLength(5);
    }
  });
});

describe('EXERCISE_ILLUSTRATIONS', () => {
  test('covers every exercise id with a bundled asset', () => {
    for (const id of EXERCISE_IDS) {
      expect(EXERCISE_ILLUSTRATIONS[id]).toBeDefined();
    }
  });
});

describe('STEP_ILLUSTRATIONS', () => {
  test('covers every exercise id with three bundled assets', () => {
    for (const id of EXERCISE_IDS) {
      expect(STEP_ILLUSTRATIONS[id]).toHaveLength(3);
      for (const image of STEP_ILLUSTRATIONS[id]) {
        expect(image).toBeDefined();
      }
    }
  });
});
