/**
 * GENERATED FILE — do not edit by hand.
 * Regenerate with: node scripts/gen-fixture-manifest.js
 *
 * Static manifest of the BlazePose landmark fixtures in
 * <repo>/fixtures/landmarks/<exerciseId>/<scenario>.json. Metro cannot do
 * dynamic require() calls, so every fixture is referenced explicitly here.
 * The exercise screen's replay mode (dev menu) loads fixtures through
 * {@link getFixture}; tests use {@link listFixtures} to enumerate them.
 */

import type { LandmarkFixture } from './fixtureTypes';
import fixture_0 from '../../../../fixtures/landmarks/heel_slide/bent_secondary.json';
import fixture_1 from '../../../../fixtures/landmarks/heel_slide/correct_reps.json';
import fixture_2 from '../../../../fixtures/landmarks/heel_slide/dropout.json';
import fixture_3 from '../../../../fixtures/landmarks/heel_slide/exceeds_max.json';
import fixture_4 from '../../../../fixtures/landmarks/heel_slide/jitter.json';
import fixture_5 from '../../../../fixtures/landmarks/heel_slide/too_shallow.json';
import fixture_6 from '../../../../fixtures/landmarks/mini_squat/bent_secondary.json';
import fixture_7 from '../../../../fixtures/landmarks/mini_squat/correct_reps.json';
import fixture_8 from '../../../../fixtures/landmarks/mini_squat/dropout.json';
import fixture_9 from '../../../../fixtures/landmarks/mini_squat/exceeds_max.json';
import fixture_10 from '../../../../fixtures/landmarks/mini_squat/jitter.json';
import fixture_11 from '../../../../fixtures/landmarks/mini_squat/too_shallow.json';
import fixture_12 from '../../../../fixtures/landmarks/seated_knee_extension/bent_secondary.json';
import fixture_13 from '../../../../fixtures/landmarks/seated_knee_extension/correct_reps.json';
import fixture_14 from '../../../../fixtures/landmarks/seated_knee_extension/dropout.json';
import fixture_15 from '../../../../fixtures/landmarks/seated_knee_extension/exceeds_max.json';
import fixture_16 from '../../../../fixtures/landmarks/seated_knee_extension/jitter.json';
import fixture_17 from '../../../../fixtures/landmarks/seated_knee_extension/too_shallow.json';
import fixture_18 from '../../../../fixtures/landmarks/straight_leg_raise/bent_secondary.json';
import fixture_19 from '../../../../fixtures/landmarks/straight_leg_raise/correct_reps.json';
import fixture_20 from '../../../../fixtures/landmarks/straight_leg_raise/dropout.json';
import fixture_21 from '../../../../fixtures/landmarks/straight_leg_raise/exceeds_max.json';
import fixture_22 from '../../../../fixtures/landmarks/straight_leg_raise/jitter.json';
import fixture_23 from '../../../../fixtures/landmarks/straight_leg_raise/too_shallow.json';

const FIXTURES: Record<string, Record<string, LandmarkFixture>> = {
  heel_slide: {
    bent_secondary: fixture_0 as LandmarkFixture,
    correct_reps: fixture_1 as LandmarkFixture,
    dropout: fixture_2 as LandmarkFixture,
    exceeds_max: fixture_3 as LandmarkFixture,
    jitter: fixture_4 as LandmarkFixture,
    too_shallow: fixture_5 as LandmarkFixture,
  },
  mini_squat: {
    bent_secondary: fixture_6 as LandmarkFixture,
    correct_reps: fixture_7 as LandmarkFixture,
    dropout: fixture_8 as LandmarkFixture,
    exceeds_max: fixture_9 as LandmarkFixture,
    jitter: fixture_10 as LandmarkFixture,
    too_shallow: fixture_11 as LandmarkFixture,
  },
  seated_knee_extension: {
    bent_secondary: fixture_12 as LandmarkFixture,
    correct_reps: fixture_13 as LandmarkFixture,
    dropout: fixture_14 as LandmarkFixture,
    exceeds_max: fixture_15 as LandmarkFixture,
    jitter: fixture_16 as LandmarkFixture,
    too_shallow: fixture_17 as LandmarkFixture,
  },
  straight_leg_raise: {
    bent_secondary: fixture_18 as LandmarkFixture,
    correct_reps: fixture_19 as LandmarkFixture,
    dropout: fixture_20 as LandmarkFixture,
    exceeds_max: fixture_21 as LandmarkFixture,
    jitter: fixture_22 as LandmarkFixture,
    too_shallow: fixture_23 as LandmarkFixture,
  },
};

export type { LandmarkFixture } from './fixtureTypes';

export const FIXTURE_EXERCISES = Object.keys(FIXTURES);

/** All available (exerciseId, scenario) replay combinations. */
export function listFixtures(): { exerciseId: string; scenario: string }[] {
  return Object.entries(FIXTURES).flatMap(([exerciseId, scenarios]) =>
    Object.keys(scenarios).map((scenario) => ({ exerciseId, scenario })),
  );
}

/** Scenarios available for one exercise. */
export function listScenarios(exerciseId: string): string[] {
  return Object.keys(FIXTURES[exerciseId] ?? {});
}

/** Load one fixture. Throws when the combination does not exist. */
export function getFixture(exerciseId: string, scenario: string): LandmarkFixture {
  const fixture = FIXTURES[exerciseId]?.[scenario];
  if (!fixture) {
    throw new Error(`No landmark fixture for ${exerciseId}/${scenario}`);
  }
  return fixture;
}
