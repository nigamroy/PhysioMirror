import { describe, expect, it } from 'vitest';
import { EXERCISE_DEFINITIONS, ExerciseSession } from '../src/index.js';
import {
  FIXTURE_SCENARIOS,
  generateAllFixtures,
  generateExerciseFixtures,
  generateFixture,
  hasPoseBuilder,
  type LandmarkFixture,
} from '../src/fixtures/generate.js';
import { BLAZEPOSE_LANDMARK_COUNT } from '../src/types.js';

/** Definitions the generic scenario generator can synthesize. */
const GENERATED_DEFS = EXERCISE_DEFINITIONS.filter((d) => hasPoseBuilder(d.id));

/** Replay one fixture through a fresh session; return ticks + summary. */
function replay(fixture: LandmarkFixture) {
  const session = new ExerciseSession(
    EXERCISE_DEFINITIONS.find((d) => d.id === fixture.exerciseId)!,
    { nowMs: () => 0 },
  );
  const ticks = fixture.frames.map((f) => session.handleFrame(f));
  return { ticks, summary: session.end() };
}

describe('fixture generator shape', () => {
  it('generates six scenarios for each of the four exercises', () => {
    const all = generateAllFixtures();
    expect(all).toHaveLength(4 * FIXTURE_SCENARIOS.length);
    for (const fx of all) {
      expect(FIXTURE_SCENARIOS).toContain(fx.scenario);
      expect(fx.fps).toBe(30);
      expect(fx.frames.length).toBeGreaterThan(0);
    }
  });

  it('produces 33-landmark frames with monotonic timestamps', () => {
    for (const def of GENERATED_DEFS) {
      const fx = generateFixture(def.id, 'correct_reps');
      let prev = -1;
      for (const frame of fx.frames) {
        expect(frame.landmarks).toHaveLength(BLAZEPOSE_LANDMARK_COUNT);
        expect(frame.timestampMs).toBeGreaterThan(prev);
        prev = frame.timestampMs;
        for (const lm of frame.landmarks) {
          expect(lm.visibility).toBeGreaterThanOrEqual(0);
          expect(lm.visibility).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('is deterministic for the same seed', () => {
    const a = generateFixture('mini_squat', 'jitter', { seed: 7 });
    const b = generateFixture('mini_squat', 'jitter', { seed: 7 });
    expect(a).toEqual(b);
  });

  it('throws on unknown exercise ids and scenarios', () => {
    expect(() => generateFixture('nope', 'correct_reps')).toThrow('Unknown exercise id');
    expect(() =>
      // @ts-expect-error — deliberately invalid scenario
      generateFixture('mini_squat', 'bogus'),
    ).toThrow('Unknown fixture scenario');
    expect(generateExerciseFixtures('heel_slide')).toHaveLength(FIXTURE_SCENARIOS.length);
  });
});

describe('fixture replay through ExerciseSession', () => {
  for (const def of GENERATED_DEFS) {
    describe(def.id, () => {
      for (const scenario of FIXTURE_SCENARIOS) {
        it(`${scenario}: counts ${expectedRepLabel(def.id, scenario)}`, () => {
          const fx = generateFixture(def.id, scenario);
          const { ticks, summary } = replay(fx);
          const safety = ticks.flatMap((t) => t.events).filter((e) => e.type === 'safety').length;
          const form = ticks.flatMap((t) => t.events).filter((e) => e.type === 'form').length;

          expect(summary.completedReps).toBe(fx.expected.repCount);
          expect(safety).toBeGreaterThanOrEqual(fx.expected.minSafetyEvents);
          expect(form).toBeGreaterThanOrEqual(fx.expected.minFormEvents);
        });
      }
    });
  }

  it('dropout emits TRACKING_LOST and never counts the dropped rep', () => {
    for (const def of GENERATED_DEFS) {
      const fx = generateFixture(def.id, 'dropout');
      const { ticks, summary } = replay(fx);
      expect(ticks.some((t) => t.events.some((e) => e.code === 'TRACKING_LOST'))).toBe(true);
      expect(summary.completedReps).toBe(2);
    }
  });

  it('exceeds_max produces critical safety events on every exercise', () => {
    for (const def of GENERATED_DEFS) {
      const fx = generateFixture(def.id, 'exceeds_max');
      const { ticks, summary } = replay(fx);
      const criticals = ticks
        .flatMap((t) => t.events)
        .filter((e) => e.type === 'safety' && e.severity === 'critical');
      expect(criticals.length).toBeGreaterThanOrEqual(3);
      expect(summary.formViolationCounts).toHaveProperty(
        def.rules.maxAngleDeg !== undefined && def.rules.targetAngleDeg! > def.rules.restAngleDeg!
          ? 'ANGLE_ABOVE_MAX'
          : 'ANGLE_BELOW_MIN',
      );
    }
  });

  it('correct_reps produces valid rep results with peak angles near target', () => {
    for (const def of GENERATED_DEFS) {
      const fx = generateFixture(def.id, 'correct_reps');
      const { summary } = replay(fx);
      expect(summary.repResults).toHaveLength(3);
      const target = def.rules.targetAngleDeg!;
      for (const rep of summary.repResults) {
        expect(rep.valid).toBe(true);
        expect(Math.abs(rep.peakAngleDeg - target)).toBeLessThanOrEqual(
          (def.rules.toleranceDeg ?? 8) + 2,
        );
      }
      expect(summary.maxRomDeg).not.toBeNull();
      expect(summary.timeInValidRangeMs).toBeGreaterThan(0);
    }
  });

  it('jitter counts exactly the expected reps (no double counting)', () => {
    for (const def of GENERATED_DEFS) {
      const fx = generateFixture(def.id, 'jitter');
      const { summary } = replay(fx);
      expect(summary.completedReps).toBe(3);
    }
  });

  it('bent_secondary fires keep_straight form events but still counts reps', () => {
    for (const def of GENERATED_DEFS) {
      const fx = generateFixture(def.id, 'bent_secondary');
      const { ticks, summary } = replay(fx);
      expect(ticks.some((t) => t.events.some((e) => e.code === 'SECONDARY_JOINT_OFF'))).toBe(true);
      expect(summary.completedReps).toBe(3);
    }
  });
});

function expectedRepLabel(_id: string, scenario: string): string {
  switch (scenario) {
    case 'correct_reps':
    case 'jitter':
    case 'bent_secondary':
      return '3 reps';
    case 'dropout':
      return '2 reps';
    default:
      return '0 reps';
  }
}
