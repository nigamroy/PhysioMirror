/**
 * Date-range presets used by the patient-detail charts and lists.
 *
 * The sessions/alerts endpoints accept `from`/`to` query params, but the
 * analytics endpoints (`rom-trend`, `pain-trend`) do not — so the dashboard
 * fetches once and filters client-side (fine at seed scale) to keep every
 * panel on the same window.
 */

export type DateRangePreset = '7d' | '30d' | '90d' | 'all';

export const DATE_RANGE_PRESETS: readonly {
  id: DateRangePreset;
  label: string;
  /** Trailing window in days; `null` means unbounded. */
  days: number | null;
}[] = [
  { id: '7d', label: '7 days', days: 7 },
  { id: '30d', label: '30 days', days: 30 },
  { id: '90d', label: '90 days', days: 90 },
  { id: 'all', label: 'All', days: null },
];

export function presetDays(preset: DateRangePreset): number | null {
  return DATE_RANGE_PRESETS.find((p) => p.id === preset)?.days ?? null;
}

/**
 * Inclusive lower bound (ISO datetime) for a preset relative to `now`.
 * Returns `null` for the unbounded "all" preset.
 */
export function rangeStartIso(preset: DateRangePreset, now: Date = new Date()): string | null {
  const days = presetDays(preset);
  if (days === null) return null;
  return new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
}

/** True when `iso` falls inside the window starting at `startIso` (inclusive). */
export function inRange(iso: string, startIso: string | null): boolean {
  if (startIso === null) return true;
  const time = new Date(iso).getTime();
  const start = new Date(startIso).getTime();
  if (Number.isNaN(time) || Number.isNaN(start)) return true; // don't drop unparsable rows
  return time >= start;
}

/** Filter any list of records carrying an ISO timestamp field. */
export function filterByRange<T>(
  items: T[],
  startIso: string | null,
  isoOf: (item: T) => string,
): T[] {
  if (startIso === null) return items;
  return items.filter((item) => inRange(isoOf(item), startIso));
}
