/**
 * Phase 7 clinician-digest + dosage-request derivations (Sanchalan P7).
 *
 * Pure functions kept separate from React so the attention-first patient
 * ordering and the readable field-change rendering are unit-testable
 * without rendering.
 */
import type {
  ClinicianDigestPatient,
  DosageRequestFieldChanges,
  DosageRequestOut,
  PlanItemOut,
} from './types';

/**
 * Attention-needed-first ordering for the digest table: open alerts, then
 * pending dosage requests, then lowest mean quality. Patients with no
 * scored sessions (null quality) rank as most urgent under the quality key
 * — an inactive patient needs review at least as much as a poor performer.
 * Remaining ties break toward fewer sessions, then the stalest last
 * session (never-active first), then patient id for a stable order.
 */
export function sortDigestPatients(
  patients: readonly ClinicianDigestPatient[],
): ClinicianDigestPatient[] {
  return [...patients].sort((a, b) => {
    if (a.open_alerts !== b.open_alerts) return b.open_alerts - a.open_alerts;
    if (a.pending_dosage_requests !== b.pending_dosage_requests) {
      return b.pending_dosage_requests - a.pending_dosage_requests;
    }
    const qualityA = a.mean_quality_last_7d ?? -1;
    const qualityB = b.mean_quality_last_7d ?? -1;
    if (qualityA !== qualityB) return qualityA - qualityB;
    if (a.sessions_last_7d !== b.sessions_last_7d) {
      return a.sessions_last_7d - b.sessions_last_7d;
    }
    const lastA = a.last_session_at ?? '';
    const lastB = b.last_session_at ?? '';
    if (lastA !== lastB) return lastA < lastB ? -1 : 1;
    return a.patient_id.localeCompare(b.patient_id);
  });
}

/**
 * Who asked for a dosage change. The contract carries only a user id —
 * `requested_by === patient_id` means the patient asked; any other id is a
 * caregiver (decision D4: dosage changes come through the caregiver
 * queue). Null renders an em dash.
 */
export function requesterLabel(request: DosageRequestOut): string {
  if (request.requested_by === null) return '—';
  return request.requested_by === request.patient_id ? 'patient' : 'caregiver';
}

const FIELD_LABELS: Record<keyof Omit<DosageRequestFieldChanges, 'parameter_overrides'>, string> = {
  sets: 'Sets',
  reps: 'Reps',
  frequency_per_day: 'Freq / day',
  hold_seconds: 'Hold (s)',
};

function arrow(requested: number, current: number | undefined): string {
  return current !== undefined && current !== requested
    ? `${current} → ${requested}`
    : `${requested}`;
}

/**
 * Render `field_changes` readably — "Sets: 2 → 3, Reps: 10 → 12" when the
 * current plan item is known, "Sets: 3" when it is not. Never raw JSON.
 */
export function describeFieldChanges(
  changes: DosageRequestFieldChanges,
  current?: PlanItemOut | null,
): string {
  const parts: string[] = [];
  for (const [field, label] of Object.entries(FIELD_LABELS) as [
    keyof typeof FIELD_LABELS,
    string,
  ][]) {
    const requested = changes[field];
    if (requested === undefined) continue;
    const currentValue = current ? (current[field] as number | undefined) : undefined;
    parts.push(`${label}: ${arrow(requested, currentValue)}`);
  }
  for (const [key, requested] of Object.entries(changes.parameter_overrides ?? {})) {
    const currentValue = current?.parameter_overrides?.[key];
    parts.push(
      `${key}: ${arrow(requested, typeof currentValue === 'number' ? currentValue : undefined)}`,
    );
  }
  return parts.length > 0 ? parts.join(', ') : 'No field changes';
}
