/** Exercise sessions — port of app/api/routes/sessions.py. */

import { Hono } from 'hono';
import { httpError, fieldError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, user } from '../auth';
import {
  all,
  nowIso,
  one,
  sessionOut,
  uuid,
  type RepResultRow,
  type SessionRow,
  type UserRow,
} from '../db';
import {
  body,
  optList,
  optObj,
  optStr,
  pathUuid,
  queryBool,
  queryDatetime,
  queryUuid,
  reqBool,
  reqDatetime,
  reqInt,
  reqNum,
  reqUuid,
} from '../validate';
import { evaluateSessionAlerts } from '../alerts';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

interface RepResultIn {
  rep_index: number;
  peak_angle: number | null;
  valid: boolean;
  violations: unknown[];
}

function parseRepResults(v: unknown): RepResultIn[] {
  return optList(v, 'rep_results').map((raw, idx) => {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      fieldError(
        'body',
        `rep_results.${idx}`,
        'Input should be a valid object',
        'model_attributes_type',
      );
    }
    const r = raw as Record<string, unknown>;
    return {
      rep_index: reqInt(r.rep_index, `rep_results.${idx}.rep_index`, { ge: 0 }),
      peak_angle:
        r.peak_angle === undefined || r.peak_angle === null
          ? null
          : reqNum(r.peak_angle, `rep_results.${idx}.peak_angle`),
      valid:
        r.valid === undefined || r.valid === null
          ? true
          : reqBool(r.valid, `rep_results.${idx}.valid`),
      violations: optList(r.violations, `rep_results.${idx}.violations`),
    };
  });
}

async function repsFor(db: D1Database, sessionId: string): Promise<RepResultRow[]> {
  return all<RepResultRow>(
    db.prepare('SELECT * FROM rep_results WHERE session_id = ? ORDER BY rep_index').bind(sessionId),
  );
}

const app = new Hono<AppEnv>();
app.use(authMiddleware);

app.post('/', async (c) => {
  const u = user(c);
  const b = await body(c);
  const planItemId = reqUuid(b.plan_item_id, 'plan_item_id');
  const startedAt = reqDatetime(b.started_at, 'started_at');
  const endedAt =
    b.ended_at === undefined || b.ended_at === null ? null : reqDatetime(b.ended_at, 'ended_at');
  const completed =
    b.completed === undefined || b.completed === null ? false : reqBool(b.completed, 'completed');
  const summary = optObj(b.summary, 'summary');
  const appVersion = optStr(b.app_version, 'app_version', { max: 64 });
  const modelVariant = optStr(b.model_variant, 'model_variant', { max: 64 });
  const repResults = parseRepResults(b.rep_results);
  // Idempotency key sent by the mobile outbox (see migration 0002).
  const clientRequestId = optStr(b.client_request_id, 'client_request_id', { max: 64 });

  if (u.role !== 'patient') httpError(403, 'Only patients record sessions');

  // Dedupe fast path — a retry of an already-recorded upload returns the
  // original row with 200 (the outbox accepts any 2xx as synced). A hit on
  // another patient's key means a bad/guessed id → 409, not a data leak.
  if (clientRequestId !== null) {
    const existing = await one<SessionRow>(
      c.env.DB.prepare('SELECT * FROM sessions WHERE client_request_id = ?').bind(clientRequestId),
    );
    if (existing !== null) {
      if (existing.patient_id !== u.id) httpError(409, 'client_request_id already used');
      return c.json(sessionOut(existing, await repsFor(c.env.DB, existing.id)), 200);
    }
  }

  // Plan item must belong to one of the caller's own plans → else 404.
  const item = await one<{ id: string }>(
    c.env.DB.prepare(
      `SELECT pi.id FROM plan_items pi
       JOIN plans p ON pi.plan_id = p.id
       WHERE pi.id = ? AND p.patient_id = ?`,
    ).bind(planItemId, u.id),
  );
  if (item === null) httpError(404, 'Plan item not found');

  const id = uuid();
  const now = nowIso();
  const inserted = await c.env.DB.prepare(
    `INSERT INTO sessions
       (id, patient_id, plan_item_id, started_at, ended_at, completed, summary,
        app_version, model_variant, client_request_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_request_id) DO NOTHING`,
  )
    .bind(
      id,
      u.id,
      planItemId,
      startedAt,
      endedAt,
      completed ? 1 : 0,
      JSON.stringify(summary),
      appVersion,
      modelVariant,
      clientRequestId,
      now,
      now,
    )
    .run();

  if (inserted.meta.changes === 0) {
    // Lost a concurrent-insert race on the unique index — the other
    // transaction's row is canonical.
    const existing = (await one<SessionRow>(
      c.env.DB.prepare('SELECT * FROM sessions WHERE client_request_id = ?').bind(clientRequestId),
    ))!;
    if (existing.patient_id !== u.id) httpError(409, 'client_request_id already used');
    return c.json(sessionOut(existing, await repsFor(c.env.DB, existing.id)), 200);
  }

  for (const r of repResults) {
    await c.env.DB.prepare(
      `INSERT INTO rep_results (id, session_id, rep_index, peak_angle, valid, violations, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        uuid(),
        id,
        r.rep_index,
        r.peak_angle,
        r.valid ? 1 : 0,
        JSON.stringify(r.violations),
        now,
        now,
      )
      .run();
  }

  const session = (await one<SessionRow>(
    c.env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(id),
  ))!;
  await evaluateSessionAlerts(c.env, session);

  return c.json(sessionOut(session, await repsFor(c.env.DB, id)), 201);
});

app.get('/', async (c) => {
  const u = user(c);
  const patientId = queryUuid(c, 'patient_id');
  const planItemId = queryUuid(c, 'plan_item_id');
  const completed = queryBool(c, 'completed');
  const fromDt = queryDatetime(c, 'from');
  const toDt = queryDatetime(c, 'to');

  const where: string[] = [];
  const params: unknown[] = [];

  if (u.role === 'patient') {
    if (patientId !== null && patientId !== u.id) httpError(403, 'Cannot access other patients');
    where.push('s.patient_id = ?');
    params.push(u.id);
  } else if (u.role === 'admin') {
    if (patientId !== null) {
      where.push('s.patient_id = ?');
      params.push(patientId);
    }
  } else {
    // clinician / caregiver — only linked patients' sessions
    where.push('s.patient_id IN (SELECT patient_id FROM care_links WHERE linked_user_id = ?)');
    params.push(u.id);
    if (patientId !== null) {
      where.push('s.patient_id = ?');
      params.push(patientId);
    }
  }

  if (planItemId !== null) {
    where.push('s.plan_item_id = ?');
    params.push(planItemId);
  }
  if (completed !== null) {
    where.push('s.completed = ?');
    params.push(completed ? 1 : 0);
  }
  if (fromDt !== null) {
    where.push('s.started_at >= ?');
    params.push(fromDt);
  }
  if (toDt !== null) {
    where.push('s.started_at <= ?');
    params.push(toDt);
  }

  const sql = `SELECT s.* FROM sessions s${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY s.started_at DESC`;
  const sessions = await all<SessionRow>(c.env.DB.prepare(sql).bind(...params));
  const out = [];
  for (const s of sessions) out.push(sessionOut(s, await repsFor(c.env.DB, s.id)));
  return c.json(out);
});

app.get('/:session_id', async (c) => {
  const u = user(c);
  const sessionId = pathUuid(c, 'session_id');
  const session = await one<SessionRow>(
    c.env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(sessionId),
  );
  if (session === null) httpError(404, 'Session not found');
  await assertPatientAccess(c.env.DB, u, session.patient_id);
  return c.json(sessionOut(session, await repsFor(c.env.DB, session.id)));
});

export default app;
