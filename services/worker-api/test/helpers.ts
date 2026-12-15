/** Test helpers — port of tests/conftest.py.
 *
 * Each test file gets a fresh schema (migrations applied once in beforeAll);
 * `resetDb` clears all rows between tests. `seedWorld` builds the same
 * standard dataset as the pytest `world` fixture.
 */

import { beforeAll, beforeEach, expect } from 'vitest';
import { SELF, env } from 'cloudflare:test';
import initSql from '../migrations/0001_init.sql?raw';
import clientRequestIdSql from '../migrations/0002_client_request_id.sql?raw';
import aiSql from '../migrations/0003_ai.sql?raw';
import { hashPassword } from '../src/security';
import { nowIso, uuid } from '../src/db';

export const PASSWORD = 'Password123!';

export const TEMPLATE_DEFINITION: Record<string, unknown> = {
  id: 'seated_knee_extension',
  displayNameKey: 'exercise.seatedKneeExtension',
  side: 'both',
  cameraView: 'side',
  requiredLandmarks: [23, 25, 27],
  primaryAngle: { a: 23, vertex: 25, b: 27 },
  rules: { targetAngleDeg: 165, holdMs: 3000 },
  parameters: {},
  requiresClinicianReview: true,
};

/** Run SQL one statement at a time (D1 `.exec` misbehaves under the
 * vitest pool's miniflare version; per-statement prepare/run works). */
async function execStatements(sql: string): Promise<void> {
  const stmts = sql
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s.replace(/--[^\n]*/g, '').trim().length > 0);
  for (const stmt of stmts) {
    await env.DB.prepare(stmt).run();
  }
}

/** Apply migrations once + clear all rows before every test. */
export function useFreshDb(): void {
  beforeAll(async () => {
    await execStatements(initSql);
    await execStatements(clientRequestIdSql);
    await execStatements(aiSql);
  });
  beforeEach(async () => {
    // Deleting users cascades owned rows; templates are standalone.
    await env.DB.prepare('DELETE FROM users').run();
    await env.DB.prepare('DELETE FROM exercise_templates').run();
  });
}

export async function createUser(
  email: string,
  role: string,
  password = PASSWORD,
): Promise<string> {
  const id = uuid();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO users (id, email, phone, password_hash, role, preferred_language, created_at, updated_at)
     VALUES (?, ?, NULL, ?, ?, 'en', ?, ?)`,
  )
    .bind(id, email, await hashPassword(password), role, now, now)
    .run();
  return id;
}

export async function createLink(
  patientId: string,
  linkedUserId: string,
  relationship: string,
  role: string,
): Promise<string> {
  const id = uuid();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO care_links (id, patient_id, linked_user_id, relationship, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, patientId, linkedUserId, relationship, role, now, now)
    .run();
  return id;
}

export async function createTemplate(key: string): Promise<string> {
  const id = uuid();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO exercise_templates (id, key, version, definition, created_at, updated_at)
     VALUES (?, ?, 1, ?, ?, ?)`,
  )
    .bind(id, key, JSON.stringify({ ...TEMPLATE_DEFINITION, id: key }), now, now)
    .run();
  return id;
}

export async function createPlanItem(planId: string, templateId: string): Promise<string> {
  const id = uuid();
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO plan_items
       (id, plan_id, exercise_template_id, side, sets, reps, hold_seconds,
        frequency_per_day, parameter_overrides, created_at, updated_at)
     VALUES (?, ?, ?, 'right', 3, 10, 3, 2, '{"targetAngleDeg":160}', ?, ?)`,
  )
    .bind(id, planId, templateId, now, now)
    .run();
  return id;
}

export async function api(
  path: string,
  opts: { method?: string; token?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  return SELF.fetch(`http://localhost${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
}

export async function login(email: string, password = PASSWORD): Promise<string> {
  const resp = await api('/api/v1/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (resp.status !== 200) throw new Error(`login failed for ${email}: ${resp.status}`);
  const body = (await resp.json()) as { access_token: string };
  return body.access_token;
}

export async function myId(token: string): Promise<string> {
  const resp = await api('/api/v1/auth/me', { token });
  const body = (await resp.json()) as { user: { id: string } };
  return body.user.id;
}

// ---------------------------------------------------------------------------
// SSE helpers — the streaming AI endpoints (/ai/chat, /ai/session-summary,
// /ai/clinician-brief) emit `event: <name>\ndata: <json>` frames.
// ---------------------------------------------------------------------------

export interface SseEvent {
  event: string;
  data: Record<string, unknown> | null;
}

/** Drain an SSE Response body into ordered {event, data} records. */
export async function readSse(resp: Response): Promise<SseEvent[]> {
  const text = await resp.text();
  const events: SseEvent[] = [];
  for (const frame of text.split('\n\n')) {
    if (frame.trim() === '') continue;
    let event = 'message';
    let data = '';
    for (const line of frame.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) {
        data += (data === '' ? '' : '\n') + line.slice(5).trimStart();
      }
    }
    events.push({
      event,
      data: data === '' ? null : (JSON.parse(data) as Record<string, unknown>),
    });
  }
  return events;
}

/** Concatenated 'token' deltas — the streamed answer text. */
export function sseText(events: SseEvent[]): string {
  return events
    .filter((e) => e.event === 'token')
    .map((e) => String(e.data?.delta ?? ''))
    .join('');
}

/** The terminal 'done' event payload (fails the test if absent). */
export function sseDone(events: SseEvent[]): Record<string, unknown> {
  const done = events.find((e) => e.event === 'done');
  expect(done, 'expected a done event').toBeDefined();
  return done!.data ?? {};
}

/** Build an upstream-style SSE byte stream (what env.AI.run returns for
 * stream:true). Frames are raw text; each is enqueued as one read chunk —
 * pass split strings to exercise partial-line buffering. */
export function aiSseStream(frames: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const f of frames) c.enqueue(enc.encode(f));
      c.close();
    },
  });
}

/** One OpenAI-style streamed chunk: `data: {choices:[{delta,finish_reason}]}`. */
export function aiDeltaChunk(
  delta: Record<string, unknown>,
  finishReason: string | null = null,
): string {
  return `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
}

export const AI_SSE_DONE = 'data: [DONE]\n\n';

export interface World {
  admin: string;
  clinician: string;
  clinician2: string; // not linked to anyone
  caregiver: string;
  patient1: string;
  patient2: string;
  patient3: string; // not linked to anyone
  templates: Record<string, string>;
  planId: string;
  planItems: string[];
}

/** Standard dataset — mirrors the pytest `world` fixture. */
export async function seedWorld(): Promise<World> {
  const admin = await createUser('admin@test.dev', 'admin');
  const clinician = await createUser('clinician@test.dev', 'clinician');
  const clinician2 = await createUser('clinician2@test.dev', 'clinician');
  const caregiver = await createUser('caregiver@test.dev', 'caregiver');
  const patient1 = await createUser('patient1@test.dev', 'patient');
  const patient2 = await createUser('patient2@test.dev', 'patient');
  const patient3 = await createUser('patient3@test.dev', 'patient');

  await createLink(patient1, clinician, 'physio', 'clinician');
  await createLink(patient2, clinician, 'physio', 'clinician');
  await createLink(patient1, caregiver, 'spouse', 'caregiver');

  const templates: Record<string, string> = {};
  for (const key of ['seated_knee_extension', 'heel_slide']) {
    templates[key] = await createTemplate(key);
  }

  const planId = uuid();
  const now = nowIso();
  const today = new Date().toISOString().slice(0, 10);
  await env.DB.prepare(
    `INSERT INTO plans (id, patient_id, clinician_id, start_date, end_date, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, NULL, 'active', ?, ?)`,
  )
    .bind(planId, patient1, clinician, today, now, now)
    .run();
  const planItems = [
    await createPlanItem(planId, templates['seated_knee_extension']!),
    await createPlanItem(planId, templates['heel_slide']!),
  ];

  return {
    admin,
    clinician,
    clinician2,
    caregiver,
    patient1,
    patient2,
    patient3,
    templates,
    planId,
    planItems,
  };
}
