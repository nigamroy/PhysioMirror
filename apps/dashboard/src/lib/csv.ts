/**
 * Client-side CSV export for a patient's sessions. Pure string building so
 * it is unit-testable; `downloadCsv` is the only DOM-touching piece.
 */
import { sessionCompletedReps, sessionTargetReps } from './format';
import type { AlertOut, PainPoint, SessionOut } from './types';

export interface SessionsCsvInput {
  sessions: SessionOut[];
  /** Pain trend points for the patient — matched to sessions by session_id. */
  painPoints: PainPoint[];
  /** Patient alerts — matched to sessions via `payload.session_id`. */
  alerts: AlertOut[];
  /** Resolve a plan_item_id to a display name. */
  exerciseNameForItem: (planItemId: string | null) => string;
}

/** RFC 4180-ish escaping: quote when the field contains , " or a newline. */
export function csvField(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '';
  const text = String(value);
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function latestPain(painPoints: PainPoint[], sessionId: string, timing: string): number | '' {
  let best: PainPoint | null = null;
  for (const point of painPoints) {
    if (point.session_id !== sessionId || point.timing !== timing) continue;
    if (best === null || point.recorded_at > best.recorded_at) best = point;
  }
  return best === null ? '' : best.score;
}

function alertCountForSession(alerts: AlertOut[], sessionId: string): number {
  return alerts.filter((alert) => alert.payload?.session_id === sessionId).length;
}

function peakAngleDeg(session: SessionOut): number | '' {
  const fromSummary = session.summary?.peakAngleDeg;
  if (typeof fromSummary === 'number' && Number.isFinite(fromSummary)) return fromSummary;
  const angles = (session.rep_results ?? [])
    .map((r) => r.peak_angle)
    .filter((a): a is number => typeof a === 'number');
  return angles.length > 0 ? Math.max(...angles) : '';
}

function durationMinutes(session: SessionOut): number | '' {
  if (!session.ended_at) return '';
  const ms = new Date(session.ended_at).getTime() - new Date(session.started_at).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  return Math.round(ms / 60000);
}

/** `toISOString()` throws on an invalid date — fall back to the raw value. */
function safeIso(iso: string): string {
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? iso : parsed.toISOString();
}

const HEADER = [
  'Date',
  'Exercise',
  'Reps achieved',
  'Reps planned',
  'Peak angle (deg)',
  'Pain before',
  'Pain after',
  'Duration (min)',
  'Alerts',
] as const;

/** Build the CSV document (CRLF rows, with header) for the given sessions. */
export function buildSessionsCsv({
  sessions,
  painPoints,
  alerts,
  exerciseNameForItem,
}: SessionsCsvInput): string {
  const rows = sessions.map((session) =>
    [
      safeIso(session.started_at),
      exerciseNameForItem(session.plan_item_id),
      sessionCompletedReps(session) ?? '',
      sessionTargetReps(session) ?? '',
      peakAngleDeg(session),
      latestPain(painPoints, session.id, 'before'),
      latestPain(painPoints, session.id, 'after'),
      durationMinutes(session),
      alertCountForSession(alerts, session.id),
    ]
      .map(csvField)
      .join(','),
  );
  return [HEADER.join(','), ...rows].join('\r\n') + '\r\n';
}

/** Trigger a browser download of `contents` as a CSV file. */
export function downloadCsv(filename: string, contents: string): void {
  const blob = new Blob([contents], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
