import { Share } from 'react-native';
import type { TFunction } from 'i18next';

import type { PainEntryOut, SessionOut } from './client';
import { formatDurationMs } from './format';

function numberField(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' ? value : null;
}

export interface SessionShareContext {
  /** Resolved exercise display name (already localized by the caller). */
  exerciseName: string;
  /** Linked pain entries — the before/after pair is lifted out of them. */
  painEntries?: PainEntryOut[];
}

/**
 * Percentage of reps the engine judged valid — the "quality" figure for the
 * share text. Null when the session has no per-rep rows to score.
 */
export function sessionQualityPercent(session: SessionOut): number | null {
  const reps = session.rep_results;
  if (reps.length === 0) return null;
  const valid = reps.filter((r) => r.valid).length;
  return Math.round((100 * valid) / reps.length);
}

/**
 * Plain-text share body for one session: exercise, date, reps, quality %,
 * pain before/after and duration — one localized line each, joined by
 * newlines. Missing fields simply drop their line.
 */
export function buildSessionShareText(
  t: TFunction,
  session: SessionOut,
  { exerciseName, painEntries }: SessionShareContext,
): string {
  const lines: string[] = [t('share.title'), t('share.exercise', { name: exerciseName })];

  const started = new Date(session.started_at);
  lines.push(
    t('share.date', {
      date: Number.isNaN(started.getTime()) ? '—' : started.toLocaleString(),
    }),
  );

  const completedReps = numberField(session.summary, 'completedReps');
  const targetReps = numberField(session.summary, 'targetReps');
  if (completedReps !== null) {
    lines.push(
      targetReps !== null
        ? t('share.reps', { completed: completedReps, target: targetReps })
        : t('share.repsNoTarget', { completed: completedReps }),
    );
  }

  const quality = sessionQualityPercent(session);
  if (quality !== null) lines.push(t('share.quality', { percent: quality }));

  const painBefore = painEntries?.find((e) => e.timing === 'before');
  const painAfter = painEntries?.find((e) => e.timing === 'after');
  if (painBefore || painAfter) {
    lines.push(
      t('share.pain', {
        before: painBefore?.score ?? '–',
        after: painAfter?.score ?? '–',
      }),
    );
  }

  const ended = session.ended_at !== null ? new Date(session.ended_at) : null;
  if (ended !== null && !Number.isNaN(started.getTime()) && !Number.isNaN(ended.getTime())) {
    lines.push(
      t('share.duration', { duration: formatDurationMs(ended.getTime() - started.getTime()) }),
    );
  }

  return lines.join('\n');
}

/** Fire the OS share sheet with the formatted session summary. */
export async function shareSessionSummary(
  t: TFunction,
  session: SessionOut,
  context: SessionShareContext,
): Promise<void> {
  await Share.share({ message: buildSessionShareText(t, session, context) });
}
