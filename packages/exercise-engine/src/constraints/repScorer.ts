/**
 * Rep scoring (P1-T6): every completed rep cycle produces a {@link RepScore}
 * — counted or not.
 *
 * `quality` starts at 100 and is deducted by severity-weighted fault time:
 * each fault episode contributes `weight × seconds-overlapping-the-rep`.
 * `invalidatesRep` faults leave the rep uncounted but still logged (the score
 * and its faults land in `summary.repScores` and `summary.faults`).
 *
 * The weights below are placeholders pending clinician review.
 */

import type { FaultSeverity } from '@physiomirror/exercise-schema';
import type { Episode } from './evaluator.js';
import type { RepAttempt, RepScore } from './types.js';

/** Quality points deducted per second of fault, by severity. Placeholders. */
const SEVERITY_DEDUCTION_PER_SEC: Record<FaultSeverity, number> = {
  critical: 40,
  warning: 20,
  info: 5,
};

/** Milliseconds of `[episode]` overlapping `[startMs, endMs]`. */
function overlapMs(episode: Episode, startMs: number, endMs: number): number {
  const end = episode.endTs ?? endMs;
  return Math.max(0, Math.min(end, endMs) - Math.max(episode.onsetTs, startMs));
}

export function scoreRep(
  attempt: RepAttempt,
  episodes: readonly Episode[],
  repIndex: number,
): RepScore {
  let deduction = 0;
  let invalid = false;
  const faults: RepScore['faults'] = [];

  for (const episode of episodes) {
    const ms = overlapMs(episode, attempt.startMs, attempt.endMs);
    if (ms <= 0) continue;
    deduction += SEVERITY_DEDUCTION_PER_SEC[episode.constraint.severity] * (ms / 1000);
    invalid ||= episode.constraint.invalidatesRep;
    faults.push({
      constraintId: episode.constraint.id,
      severity: episode.constraint.severity,
      category: episode.constraint.category,
      phase: episode.phase,
      onsetTs: episode.onsetTs,
      endTs: episode.endTs,
      peakDeviation: episode.peakDeviation,
    });
  }

  return {
    repIndex,
    counted: !invalid,
    peakValue: attempt.peakValue,
    holdAchievedMs: Math.round(attempt.holdAchievedMs),
    tempo: { liftMs: Math.round(attempt.liftMs), lowerMs: Math.round(attempt.lowerMs) },
    faultCount: faults.length,
    quality: Math.max(0, Math.min(100, Math.round(100 - deduction))),
    faults,
  };
}
