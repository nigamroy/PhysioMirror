/** Server-side alert rules, evaluated on write — port of app/services/alerts.py.
 *
 * 1. pain_increase      — pain_after - pain_before >= 3 for a session
 * 2. high_pain          — any pain score >= 8 → critical
 * 3. safety_violations  — >= N reps with violations in one session (default 3)
 * 4. inactivity         — no completed session for N days (default 2),
 *                         deduplicated while unacknowledged
 */

import { safetyViolationThreshold, inactivityAlertDays, type Env } from './env';
import { all, nowIso, one, uuid, type PainEntryRow, type SessionRow } from './db';

export const PAIN_INCREASE_DELTA = 3;
export const HIGH_PAIN_SCORE = 8;

async function createAlert(
  db: D1Database,
  patientId: string,
  type: string,
  severity: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const now = nowIso();
  await db
    .prepare(
      `INSERT INTO alerts (id, patient_id, type, severity, payload, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(uuid(), patientId, type, severity, JSON.stringify(payload), now, now)
    .run();
}

/** Rule 3 — too many rep-level safety violations in one session. */
export async function evaluateSessionAlerts(env: Env, session: SessionRow): Promise<void> {
  const threshold = safetyViolationThreshold(env);
  const rows = await all<{ violations: string }>(
    env.DB.prepare('SELECT violations FROM rep_results WHERE session_id = ?').bind(session.id),
  );
  const violationReps = rows.filter((r) => {
    const v = JSON.parse(r.violations || '[]') as unknown[];
    return v.length > 0;
  }).length;

  if (violationReps < threshold) return;
  await createAlert(env.DB, session.patient_id, 'safety_violations', 'warning', {
    session_id: session.id,
    plan_item_id: session.plan_item_id,
    reps_with_violations: violationReps,
    threshold,
  });
}

/** Rules 1 & 2 — high pain score; after-minus-before delta for a session. */
export async function evaluatePainEntryAlerts(env: Env, entry: PainEntryRow): Promise<void> {
  if (entry.score >= HIGH_PAIN_SCORE) {
    await createAlert(env.DB, entry.patient_id, 'high_pain', 'critical', {
      pain_entry_id: entry.id,
      session_id: entry.session_id,
      score: entry.score,
    });
  }

  if (entry.timing === 'after' && entry.session_id !== null) {
    const before = await one<PainEntryRow>(
      env.DB.prepare(
        `SELECT * FROM pain_entries
         WHERE session_id = ? AND timing = 'before'
         ORDER BY created_at DESC LIMIT 1`,
      ).bind(entry.session_id),
    );
    if (before !== null && entry.score - before.score >= PAIN_INCREASE_DELTA) {
      await createAlert(env.DB, entry.patient_id, 'pain_increase', 'warning', {
        session_id: entry.session_id,
        before_score: before.score,
        after_score: entry.score,
        delta: entry.score - before.score,
      });
    }
  }
}

/** Rule 4 — no completed session for `days` days.
 *
 * Patients who never completed a session are measured against their account
 * created_at. Skips patients with an unacknowledged inactivity alert.
 * Returns [patients_checked, alerts_created].
 */
export async function runInactivityCheck(env: Env, days?: number): Promise<[number, number]> {
  const window = days ?? inactivityAlertDays(env);
  const cutoff = new Date(Date.now() - window * 24 * 60 * 60 * 1000).toISOString();

  const patients = await all<{ id: string; created_at: string }>(
    env.DB.prepare("SELECT id, created_at FROM users WHERE role = 'patient'"),
  );
  let created = 0;

  for (const patient of patients) {
    const last = await one<{ last: string | null }>(
      env.DB.prepare(
        'SELECT MAX(started_at) AS last FROM sessions WHERE patient_id = ? AND completed = 1',
      ).bind(patient.id),
    );
    const reference = last?.last ?? patient.created_at;
    if (reference >= cutoff) continue;

    const existing = await one<{ id: string }>(
      env.DB.prepare(
        `SELECT id FROM alerts
         WHERE patient_id = ? AND type = 'inactivity' AND acknowledged_at IS NULL`,
      ).bind(patient.id),
    );
    if (existing !== null) continue;

    await createAlert(env.DB, patient.id, 'inactivity', 'info', {
      days_inactive: window,
      last_completed_session_at: reference,
    });
    created += 1;
  }

  return [patients.length, created];
}
