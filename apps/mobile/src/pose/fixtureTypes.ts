import type { PoseFrame } from '@physiomirror/exercise-engine';

/**
 * Shape of one JSON landmark fixture in <repo>/fixtures/landmarks/.
 * See fixtures/README.md — frames carry 33 BlazePose landmarks each.
 */
export interface LandmarkFixture {
  exerciseId: string;
  scenario: string;
  fps: number;
  /** Replay contract: what an ExerciseSession must produce from this file. */
  expected: {
    repCount?: number;
    minSafetyEvents?: number;
    minFormEvents?: number;
  };
  frames: PoseFrame[];
}
