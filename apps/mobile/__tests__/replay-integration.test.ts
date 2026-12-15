import { describe, expect, test } from '@jest/globals';
import {
  EXERCISE_DEFINITIONS,
  ExerciseSession,
  type SessionTick,
} from '@physiomirror/exercise-engine';

import { FIXTURE_EXERCISES, getFixture } from '../src/pose/fixtures';
import { ReplaySource } from '../src/pose/ReplaySource';

/**
 * End-to-end pipeline: ReplaySource → ExerciseSession for every shipped
 * exercise that has synthesized landmark fixtures, driven entirely by
 * those fixtures. Phase-4 exercises (torso-normalized signals) and
 * `guided` isometrics have no pose builder — they are covered by the
 * engine's own programmatic fixture tests. This is the same path the
 * exercise screen uses in replay mode — only the frame transport is
 * swapped.
 */
const REPLAYABLE = EXERCISE_DEFINITIONS.filter((d) => FIXTURE_EXERCISES.includes(d.id));

describe('replay integration: ReplaySource → ExerciseSession', () => {
  for (const definition of REPLAYABLE) {
    test(`${definition.id}/correct_reps produces the expected rep count`, async () => {
      const fixture = getFixture(definition.id, 'correct_reps');
      const session = new ExerciseSession(definition);
      const source = new ReplaySource(fixture, { speed: 'asap' });

      const ticks: SessionTick[] = [];
      source.onFrame((frame) => ticks.push(session.handleFrame(frame)));
      await source.start();

      const summary = session.end();
      expect(ticks.length).toBe(fixture.frames.length);
      expect(summary.completedReps).toBe(fixture.expected.repCount);
      const safetyCount = summary.events.filter((e) => e.type === 'safety').length;
      expect(safetyCount).toBeGreaterThanOrEqual(fixture.expected.minSafetyEvents ?? 0);
    });

    test(`${definition.id}/exceeds_max raises safety events`, async () => {
      const fixture = getFixture(definition.id, 'exceeds_max');
      const session = new ExerciseSession(definition);
      const source = new ReplaySource(fixture, { speed: 'asap' });

      source.onFrame((frame) => session.handleFrame(frame));
      await source.start();

      const summary = session.end();
      const safetyEvents = summary.events.filter((e) => e.type === 'safety');
      expect(safetyEvents.length).toBeGreaterThanOrEqual(fixture.expected.minSafetyEvents ?? 1);
      // Every safety event must carry a translatable messageKey.
      for (const e of safetyEvents) {
        expect(e.messageKey).toMatch(/^feedback\./);
      }
    });
  }

  test('all 24 fixtures run through the pipeline without throwing', async () => {
    for (const definition of REPLAYABLE) {
      for (const scenario of [
        'correct_reps',
        'too_shallow',
        'exceeds_max',
        'bent_secondary',
        'dropout',
        'jitter',
      ]) {
        const fixture = getFixture(definition.id, scenario);
        const session = new ExerciseSession(definition);
        const source = new ReplaySource(fixture, { speed: 'asap' });
        source.onFrame((frame) => session.handleFrame(frame));
        await source.start();
        const summary = session.end();
        expect(summary.exerciseId).toBe(definition.id);
        expect(summary.startedAtMs).toBeLessThanOrEqual(summary.endedAtMs);
      }
    }
  });
});
