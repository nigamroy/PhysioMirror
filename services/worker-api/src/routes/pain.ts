/** Pain entries — port of app/api/routes/pain.py. */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { authMiddleware, user } from '../auth';
import {
  all,
  nowIso,
  one,
  painEntryOut,
  uuid,
  type PainEntryRow,
  type SessionRow,
  type UserRow,
} from '../db';
import {
  body,
  optStr,
  optUuid,
  queryDatetime,
  queryEnum,
  queryUuid,
  reqEnum,
  reqInt,
} from '../validate';
import { evaluatePainEntryAlerts } from '../alerts';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const TIMINGS = ['before', 'after', 'adhoc'] as const;

const app = new Hono<AppEnv>();
app.use(authMiddleware);

app.post('/', async (c) => {
  const u = user(c);
  const b = await body(c);
  const sessionId = optUuid(b.session_id, 'session_id');
  const timing = reqEnum(b.timing, 'timing', TIMINGS);
  const score = reqInt(b.score, 'score', { ge: 0, le: 10 });
  const note = optStr(b.note, 'note');
  // Idempotency key sent by the mobile outbox (see migration 0002).
  const clientRequestId = optStr(b.client_request_id, 'client_request_id', { max: 64 });

  if (u.role !== 'patient') httpError(403, 'Only patients record pain entries');

  // Dedupe fast path — a retry of an already-recorded upload returns the
  // original row with 200 (the outbox accepts any 2xx as synced). A hit on
  // another patient's key means a bad/guessed id → 409, not a data leak.
  if (clientRequestId !== null) {
    const existing = await one<PainEntryRow>(
      c.env.DB.prepare('SELECT * FROM pain_entries WHERE client_request_id = ?').bind(
        clientRequestId,
      ),
    );
    if (existing !== null) {
      if (existing.patient_id !== u.id) httpError(409, 'client_request_id already used');
      return c.json(painEntryOut(existing), 200);
    }
  }

  if (sessionId !== null) {
    const session = await one<SessionRow>(
      c.env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(sessionId),
    );
    if (session === null || session.patient_id !== u.id) httpError(404, 'Session not found');
  }

  const id = uuid();
  const now = nowIso();
  const inserted = await c.env.DB.prepare(
    `INSERT INTO pain_entries
       (id, patient_id, session_id, timing, score, note, client_request_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(client_request_id) DO NOTHING`,
  )
    .bind(id, u.id, sessionId, timing, score, note, clientRequestId, now, now)
    .run();

  if (inserted.meta.changes === 0) {
    // Lost a concurrent-insert race on the unique index — the other
    // transaction's row is canonical.
    const existing = (await one<PainEntryRow>(
      c.env.DB.prepare('SELECT * FROM pain_entries WHERE client_request_id = ?').bind(
        clientRequestId,
      ),
    ))!;
    if (existing.patient_id !== u.id) httpError(409, 'client_request_id already used');
    return c.json(painEntryOut(existing), 200);
  }

  const entry = (await one<PainEntryRow>(
    c.env.DB.prepare('SELECT * FROM pain_entries WHERE id = ?').bind(id),
  ))!;
  await evaluatePainEntryAlerts(c.env, entry);

  return c.json(painEntryOut(entry), 201);
});

app.get('/', async (c) => {
  const u = user(c);
  const patientId = queryUuid(c, 'patient_id');
  const sessionId = queryUuid(c, 'session_id');
  const timing = queryEnum(c, 'timing', TIMINGS);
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

  if (sessionId !== null) {
    where.push('session_id = ?');
    params.push(sessionId);
  }
  if (timing !== null) {
    where.push('timing = ?');
    params.push(timing);
  }
  if (fromDt !== null) {
    where.push('created_at >= ?');
    params.push(fromDt);
  }
  if (toDt !== null) {
    where.push('created_at <= ?');
    params.push(toDt);
  }

  const sql = `SELECT * FROM pain_entries WHERE ${where.join(' AND ')} ORDER BY created_at DESC`;
  const entries = await all<PainEntryRow>(c.env.DB.prepare(sql).bind(...params));
  return c.json(entries.map(painEntryOut));
});

export default app;
