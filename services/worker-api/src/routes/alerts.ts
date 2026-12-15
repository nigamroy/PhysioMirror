/** Alerts — port of app/api/routes/alerts.py. */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, user } from '../auth';
import { alertOut, all, nowIso, one, type AlertRow, type UserRow } from '../db';
import { pathUuid, queryBool, queryDatetime, queryUuid } from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();
app.use(authMiddleware);

app.get('/', async (c) => {
  const u = user(c);
  const patientId = queryUuid(c, 'patient_id');
  const unackOnly = queryBool(c, 'unacknowledged_only') ?? false;
  const fromDt = queryDatetime(c, 'from');
  const toDt = queryDatetime(c, 'to');

  const where: string[] = [];
  const params: unknown[] = [];

  if (u.role === 'patient') {
    if (patientId !== null && patientId !== u.id) httpError(403, 'Cannot access other patients');
    where.push('patient_id = ?');
    params.push(u.id);
  } else if (u.role === 'admin') {
    if (patientId !== null) {
      where.push('patient_id = ?');
      params.push(patientId);
    }
  } else {
    where.push('patient_id IN (SELECT patient_id FROM care_links WHERE linked_user_id = ?)');
    params.push(u.id);
    if (patientId !== null) {
      where.push('patient_id = ?');
      params.push(patientId);
    }
  }

  if (unackOnly) where.push('acknowledged_at IS NULL');
  if (fromDt !== null) {
    where.push('created_at >= ?');
    params.push(fromDt);
  }
  if (toDt !== null) {
    where.push('created_at <= ?');
    params.push(toDt);
  }

  const sql = `SELECT * FROM alerts WHERE ${where.join(' AND ')} ORDER BY created_at DESC`;
  const alerts = await all<AlertRow>(c.env.DB.prepare(sql).bind(...params));
  return c.json(alerts.map(alertOut));
});

app.post('/:alert_id/acknowledge', async (c) => {
  const u = user(c);
  const alertId = pathUuid(c, 'alert_id');

  if (u.role === 'patient') httpError(403, 'Patients cannot acknowledge alerts');
  const alert = await one<AlertRow>(
    c.env.DB.prepare('SELECT * FROM alerts WHERE id = ?').bind(alertId),
  );
  if (alert === null) httpError(404, 'Alert not found');
  await assertPatientAccess(c.env.DB, u, alert.patient_id);

  const now = nowIso();
  await c.env.DB.prepare(
    'UPDATE alerts SET acknowledged_by = ?, acknowledged_at = ?, updated_at = ? WHERE id = ?',
  )
    .bind(u.id, now, now, alert.id)
    .run();
  const updated = (await one<AlertRow>(
    c.env.DB.prepare('SELECT * FROM alerts WHERE id = ?').bind(alert.id),
  ))!;
  return c.json(alertOut(updated));
});

export default app;
