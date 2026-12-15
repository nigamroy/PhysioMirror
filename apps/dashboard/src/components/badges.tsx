import type { AlertSeverity } from '@/lib/types';

/** Adherence % badge — green ≥ 80, amber ≥ 50, red below. */
export function AdherenceBadge({ pct }: { pct: number | null }) {
  if (pct === null || !Number.isFinite(pct)) {
    return (
      <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
        adherence —
      </span>
    );
  }
  // Server counts extra sessions above the plan — cap the display at 100%.
  const display = Math.min(100, Math.max(0, Math.round(pct)));
  const tone =
    display >= 80
      ? 'bg-emerald-100 text-emerald-800'
      : display >= 50
        ? 'bg-amber-100 text-amber-800'
        : 'bg-red-100 text-red-800';
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}
    >
      adherence {display}%
    </span>
  );
}

const SEVERITY_TONES: Record<AlertSeverity, string> = {
  critical: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-800',
  info: 'bg-sky-100 text-sky-800',
};

export function SeverityBadge({ severity }: { severity: AlertSeverity }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${SEVERITY_TONES[severity]}`}
    >
      {severity}
    </span>
  );
}

/** Unacknowledged alert count, coloured by the worst severity present. */
export function AlertCountBadge({ count, worst }: { count: number; worst: AlertSeverity | null }) {
  if (count === 0) {
    return (
      <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-500">
        no alerts
      </span>
    );
  }
  const tone = worst ? SEVERITY_TONES[worst] : SEVERITY_TONES.info;
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${tone}`}
    >
      {count} alert{count === 1 ? '' : 's'}
    </span>
  );
}

export function worstSeverity(severities: AlertSeverity[]): AlertSeverity | null {
  if (severities.includes('critical')) return 'critical';
  if (severities.includes('warning')) return 'warning';
  if (severities.includes('info')) return 'info';
  return null;
}
