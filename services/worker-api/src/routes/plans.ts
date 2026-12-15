/** Rehab plans — port of app/api/routes/plans.py. */

import { Hono } from 'hono';
import { httpError, fieldError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, isLinked, user } from '../auth';
import {
  all,
  nowIso,
  one,
  planOut,
  uuid,
  type PlanItemRow,
  type PlanRow,
  type UserRow,
} from '../db';
import {
  body,
  optEnum,
  optList,
  optObj,
  pathUuid,
  queryUuid,
  reqDate,
  reqEnum,
  reqInt,
  reqNum,
  reqUuid,
} from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const SIDES = ['left', 'right', 'both'] as const;
const PLAN_STATUSES = ['draft', 'active', 'completed', 'cancelled'] as const;

interface PlanItemIn {
  exercise_template_id: string;
  side: string;
  sets: number;
  reps: number;
  hold_seconds: number;
  frequency_per_day: number;
  parameter_overrides: Record<string, unknown>;
}

function parseItems(v: unknown, field = 'items', requiredMin = 1): PlanItemIn[] {
  const list = optList(v, field);
  if (list.length < requiredMin) {
    fieldError('body', field, `List should have at least ${requiredMin} item`, 'too_short', v);
  }
  return list.map((raw, idx) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      fieldError(
        'body',
        `${field}.${idx}`,
        'Input should be a valid object',
        'model_attributes_type',
      );
    }
    const i = raw as Record<string, unknown>;
    return {
      exercise_template_id: reqUuid(i.exercise_template_id, `${field}.${idx}.exercise_template_id`),
      side: optEnum(i.side, `${field}.${idx}.side`, SIDES, 'both'),
      sets: reqInt(i.sets, `${field}.${idx}.sets`, { ge: 1, le: 50 }),
      reps: reqInt(i.reps, `${field}.${idx}.reps`, { ge: 1, le: 200 }),
      hold_seconds:
        i.hold_seconds === undefined || i.hold_seconds === null
          ? 0
          : reqNum(i.hold_seconds, `${field}.${idx}.hold_seconds`, { ge: 0, le: 600 }),
      frequency_per_day:
        i.frequency_per_day === undefined || i.frequency_per_day === null
          ? 1
          : reqInt(i.frequency_per_day, `${field}.${idx}.frequency_per_day`, { ge: 1, le: 20 }),
      parameter_overrides: optObj(i.parameter_overrides, `${field}.${idx}.parameter_overrides`),
    };
  });
}

const app = new Hono<AppEnv>();
app.use(authMiddleware);

async function planWithItems(
  db: D1Database,
  planId: string,
): Promise<[PlanRow, PlanItemRow[]] | null> {
  const plan = await one<PlanRow>(db.prepare('SELECT * FROM plans WHERE id = ?').bind(planId));
  if (plan === null) return null;
  const items = await all<PlanItemRow>(
    db
      .prepare('SELECT * FROM plan_items WHERE plan_id = ? ORDER BY created_at, rowid')
      .bind(planId),
  );
  return [plan, items];
}

async function plansWithItems(db: D1Database, plans: PlanRow[]) {
  const out = [];
  for (const p of plans) {
    const items = await all<PlanItemRow>(
      db
        .prepare('SELECT * FROM plan_items WHERE plan_id = ? ORDER BY created_at, rowid')
        .bind(p.id),
    );
    out.push(planOut(p, items));
  }
  return out;
}

/** Only a linked clinician (or admin) may write plans for a patient. */
async function requirePlanWriteAccess(
  db: D1Database,
  u: UserRow,
  patientId: string,
): Promise<void> {
  if (u.role === 'admin') return;
  if (u.role !== 'clinician') httpError(403, 'Only clinicians may write plans');
  if (!(await isLinked(db, patientId, u.id))) httpError(403, 'Not linked to this patient');
}

/** Every referenced exercise template must exist. */
async function validateItems(db: D1Database, items: PlanItemIn[]): Promise<void> {
  for (const item of items) {
    const t = await one<{ id: string }>(
      db.prepare('SELECT id FROM exercise_templates WHERE id = ?').bind(item.exercise_template_id),
    );
    if (t === null) httpError(422, `Unknown exercise_template_id: ${item.exercise_template_id}`);
  }
}

async function insertItems(db: D1Database, planId: string, items: PlanItemIn[]): Promise<void> {
  for (const i of items) {
    const now = nowIso();
    await db
      .prepare(
        `INSERT INTO plan_items
           (id, plan_id, exercise_template_id, side, sets, reps, hold_seconds,
            frequency_per_day, parameter_overrides, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        uuid(),
        planId,
        i.exercise_template_id,
        i.side,
        i.sets,
        i.reps,
        i.hold_seconds,
        i.frequency_per_day,
        JSON.stringify(i.parameter_overrides),
        now,
        now,
      )
      .run();
  }
}

app.post('/', async (c) => {
  const u = user(c);
  const b = await body(c);
  const patientId = reqUuid(b.patient_id, 'patient_id');
  const startDate = reqDate(b.start_date, 'start_date');
  const endDate =
    b.end_date === undefined || b.end_date === null ? null : reqDate(b.end_date, 'end_date');
  const status = optEnum(b.status, 'status', PLAN_STATUSES, 'draft');
  const items = parseItems(b.items);

  await requirePlanWriteAccess(c.env.DB, u, patientId);
  const patient = await one<UserRow>(
    c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(patientId),
  );
  if (patient === null || patient.role !== 'patient') httpError(404, 'Patient not found');
  await validateItems(c.env.DB, items);

  const id = uuid();
  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO plans (id, patient_id, clinician_id, start_date, end_date, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, patientId, u.role === 'clinician' ? u.id : null, startDate, endDate, status, now, now)
    .run();
  await insertItems(c.env.DB, id, items);

  const [plan, planItems] = (await planWithItems(c.env.DB, id))!;
  return c.json(planOut(plan, planItems), 201);
});

app.put('/:plan_id', async (c) => {
  const u = user(c);
  const planId = pathUuid(c, 'plan_id');

  // FastAPI validates the body before the handler runs — keep 422s ahead of 404.
  const b = await body(c);
  const startDate =
    b.start_date === undefined || b.start_date === null
      ? null
      : reqDate(b.start_date, 'start_date');
  const endDate =
    b.end_date === undefined || b.end_date === null ? null : reqDate(b.end_date, 'end_date');
  const status =
    b.status === undefined || b.status === null ? null : reqEnum(b.status, 'status', PLAN_STATUSES);
  const items = b.items === undefined || b.items === null ? null : parseItems(b.items);

  const found = await planWithItems(c.env.DB, planId);
  if (found === null) httpError(404, 'Plan not found');
  const [plan] = found;

  await requirePlanWriteAccess(c.env.DB, u, plan.patient_id);

  const now = nowIso();
  await c.env.DB.prepare(
    'UPDATE plans SET start_date = ?, end_date = ?, status = ?, updated_at = ? WHERE id = ?',
  )
    .bind(
      startDate ?? plan.start_date,
      endDate ?? plan.end_date,
      status ?? plan.status,
      now,
      plan.id,
    )
    .run();

  if (items !== null) {
    await validateItems(c.env.DB, items);
    await c.env.DB.prepare('DELETE FROM plan_items WHERE plan_id = ?').bind(plan.id).run();
    await insertItems(c.env.DB, plan.id, items);
  }

  const [updated, planItems] = (await planWithItems(c.env.DB, planId))!;
  return c.json(planOut(updated, planItems));
});

/** Patients default to themselves; staff must pass `patient_id`. */
function resolvePatientId(u: UserRow, patientId: string | null): string {
  if (patientId !== null) return patientId;
  if (u.role === 'patient') return u.id;
  httpError(422, 'patient_id query parameter is required for this role');
}

app.get('/', async (c) => {
  const u = user(c);
  const target = resolvePatientId(u, queryUuid(c, 'patient_id'));
  await assertPatientAccess(c.env.DB, u, target);
  const plans = await all<PlanRow>(
    c.env.DB.prepare('SELECT * FROM plans WHERE patient_id = ? ORDER BY start_date DESC').bind(
      target,
    ),
  );
  return c.json(await plansWithItems(c.env.DB, plans));
});

app.get('/active', async (c) => {
  const u = user(c);
  const target = resolvePatientId(u, queryUuid(c, 'patient_id'));
  await assertPatientAccess(c.env.DB, u, target);
  const plan = await one<PlanRow>(
    c.env.DB.prepare(
      `SELECT * FROM plans WHERE patient_id = ? AND status = 'active'
       ORDER BY start_date DESC LIMIT 1`,
    ).bind(target),
  );
  if (plan === null) httpError(404, 'No active plan');
  const items = await all<PlanItemRow>(
    c.env.DB.prepare('SELECT * FROM plan_items WHERE plan_id = ? ORDER BY created_at, rowid').bind(
      plan.id,
    ),
  );
  return c.json(planOut(plan, items));
});

export default app;
