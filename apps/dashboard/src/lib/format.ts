/**
 * Display / derivation helpers shared by dashboard components.
 */
import type { ExerciseTemplateOut, PlanItemOut, RepResultOut, SessionOut } from './types';

/** "2025-03-04" style ISO date for `daysAgo` days before `now`. */
export function isoDateDaysAgo(daysAgo: number, now: Date = new Date()): string {
  const d = new Date(now);
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
}

/** Default adherence window: the trailing 14 days (inclusive of today). */
export function adherenceWindow(now: Date = new Date()): { from: string; to: string } {
  return { from: isoDateDaysAgo(13, now), to: isoDateDaysAgo(0, now) };
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

/**
 * Compact "x ago" for queue ages and last-session columns. Falls back to
 * an absolute date beyond 30 days (or for future timestamps).
 */
export function formatRelativeTime(iso: string | null | undefined, now = new Date()): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const diffSec = Math.floor((now.getTime() - d.getTime()) / 1000);
  if (diffSec < 0) return formatDate(iso.slice(0, 10));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} min ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 48) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays <= 30) return `${diffDays}d ago`;
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Human-readable exercise name. Templates carry an i18n
 * `definition.displayNameKey` ("exercise.seatedKneeExtension"); until the
 * dashboard grows i18n we humanise the template `key`
 * ("seated_knee_extension" → "Seated Knee Extension").
 */
export function exerciseName(template: ExerciseTemplateOut | undefined): string {
  if (!template) return 'Unknown exercise';
  return template.key
    .split(/[_-]/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

/**
 * The `rules` object of a template definition — its keys drive the dynamic
 * parameter-override fields in the plan editor.
 */
export function templateRules(template: ExerciseTemplateOut | undefined): Record<string, unknown> {
  if (!template || template.definition === null || typeof template.definition !== 'object') {
    return {};
  }
  const rules = (template.definition as Record<string, unknown>).rules;
  if (rules === null || typeof rules !== 'object' || Array.isArray(rules)) return {};
  return rules as Record<string, unknown>;
}

/** Percentage of rep results marked valid; null when a session has none. */
export function validRepPct(repResults: RepResultOut[] | undefined): number | null {
  if (!repResults || repResults.length === 0) return null;
  const valid = repResults.filter((r) => r.valid).length;
  return Math.round((100 * valid) / repResults.length);
}

function summaryNumber(summary: Record<string, unknown>, key: string): number | null {
  const value = summary[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function sessionCompletedReps(session: SessionOut): number | null {
  return summaryNumber(session.summary, 'completedReps');
}

export function sessionTargetReps(session: SessionOut): number | null {
  return summaryNumber(session.summary, 'targetReps');
}

/** Describe a plan item's overrides compactly for the plan table. */
export function describeOverrides(item: PlanItemOut): string {
  const entries = Object.entries(item.parameter_overrides ?? {});
  if (entries.length === 0) return '—';
  return entries.map(([k, v]) => `${k}: ${String(v)}`).join(', ');
}
