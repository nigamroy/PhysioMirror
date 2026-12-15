/** Analytics — adherence, ROM trend, pain trend. Port of analytics.py. */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, user } from '../auth';
import { all, one, type PainEntryRow, type PlanItemRow, type PlanRow, type UserRow } from '../db';
import { fieldError } from '../errors';
import { queryDate, queryUuid, reqUuid } from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();
app.use(authMiddleware);

function resolvePatientId(u: UserRow, patientId: string | null): string {
  if (patientId !== null) return patientId;
  if (u.role === 'patient') return u.id;
  httpError(422, 'patient_id query parameter is required for this role');
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dateToMs(d: string): number {
  return Date.parse(`${d}T00:00:00Z`);
}

app.get('/adherence', async (c) => {
  const u = user(c);
  const target = resolvePatientId(u, queryUuid(c, 'patient_id'));
  const fromDate = queryDate(c, 'from');
  const toDate = queryDate(c, 'to');
  await assertPatientAccess(c.env.DB, u, target);
  if (toDate < fromDate) httpError(422, 'to < from');

  // Plans overlapping [from, to].
  const plans = await all<PlanRow>(
    c.env.DB.prepare(
      `SELECT * FROM plans
       WHERE patient_id = ? AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)`,
    ).bind(target, toDate, fromDate),
  );

  let planned = 0;
  const itemIds: string[] = [];
  for (const plan of plans) {
    const planEnd = plan.end_date ?? toDate;
    const overlapStart = plan.start_date > fromDate ? plan.start_date : fromDate;
    const overlapEnd = planEnd < toDate ? planEnd : toDate;
    const days = Math.max(
      Math.round((dateToMs(overlapEnd) - dateToMs(overlapStart)) / DAY_MS) + 1,
      0,
    );
    const items = await all<PlanItemRow>(
      c.env.DB.prepare('SELECT * FROM plan_items WHERE plan_id = ?').bind(plan.id),
    );
    for (const item of items) {
      itemIds.push(item.id);
      planned += item.frequency_per_day * days;
    }
  }

  let completed = 0;
  if (itemIds.length > 0) {
    const placeholders = itemIds.map(() => '?').join(',');
    const fromTs = new Date(dateToMs(fromDate)).toISOString();
    const toTsExclusive = new Date(dateToMs(toDate) + DAY_MS).toISOString();
    const row = await one<{ n: number }>(
      c.env.DB.prepare(
        `SELECT COUNT(*) AS n FROM sessions
         WHERE plan_item_id IN (${placeholders})
           AND completed = 1
           AND started_at >= ? AND started_at < ?`,
      ).bind(...itemIds, fromTs, toTsExclusive),
    );
    completed = row?.n ?? 0;
  }

  const pct = planned > 0 ? Math.round(((100 * completed) / planned) * 100) / 100 : 0.0;
  return c.json({
    patient_id: target,
    from_date: fromDate,
    to_date: toDate,
    planned_sessions: planned,
    completed_sessions: completed,
    adherence_pct: pct,
  });
});

app.get('/rom-trend', async (c) => {
  const u = user(c);
  const rawPlanItemId = c.req.query('plan_item_id');
  if (!rawPlanItemId) {
    fieldError('query', 'plan_item_id', 'Field required', 'missing');
  }
  const planItemId = reqUuid(rawPlanItemId, 'plan_item_id', 'query');
  const planItem = await one<PlanItemRow>(
    c.env.DB.prepare('SELECT * FROM plan_items WHERE id = ?').bind(planItemId),
  );
  if (planItem === null) httpError(404, 'Plan item not found');
  const plan = await one<PlanRow>(
    c.env.DB.prepare('SELECT * FROM plans WHERE id = ?').bind(planItem.plan_id),
  );
  if (plan === null) httpError(404, 'Plan not found');
  await assertPatientAccess(c.env.DB, u, plan.patient_id);

  const rows = await all<{ id: string; started_at: string; max_angle: number | null }>(
    c.env.DB.prepare(
      `SELECT s.id, s.started_at, MAX(r.peak_angle) AS max_angle
       FROM sessions s
       JOIN rep_results r ON r.session_id = s.id
       WHERE s.plan_item_id = ?
       GROUP BY s.id, s.started_at
       ORDER BY s.started_at ASC`,
    ).bind(planItemId),
  );
  return c.json(
    rows.map((r) => ({
      session_id: r.id,
      recorded_at: r.started_at,
      max_peak_angle: r.max_angle,
    })),
  );
});

app.get('/pain-trend', async (c) => {
  const u = user(c);
  const target = resolvePatientId(u, queryUuid(c, 'patient_id'));
  await assertPatientAccess(c.env.DB, u, target);

  const entries = await all<PainEntryRow>(
    c.env.DB.prepare(
      'SELECT * FROM pain_entries WHERE patient_id = ? ORDER BY created_at ASC',
    ).bind(target),
  );
  return c.json(
    entries.map((e) => ({
      recorded_at: e.created_at,
      session_id: e.session_id,
      timing: e.timing,
      score: e.score,
    })),
  );
});

export default app;
