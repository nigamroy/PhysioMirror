/** Pain entries + server-side alert rules — mirrors test_pain_alerts.py. */

import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { api, login, seedWorld, useFreshDb } from './helpers';

useFreshDb();

async function postSession(token: string, planItemId: string): Promise<string> {
  const resp = await api('/api/v1/sessions', {
    method: 'POST',
    token,
    body: {
      plan_item_id: planItemId,
      started_at: new Date().toISOString(),
      completed: true,
      rep_results: [],
    },
  });
  const body = (await resp.json()) as { id: string };
  return body.id;
}

async function postPain(
  token: string,
  score: number,
  timing = 'adhoc',
  sessionId?: string,
): Promise<Response> {
  return api('/api/v1/pain-entries', {
    method: 'POST',
    token,
    body: { session_id: sessionId ?? null, timing, score },
  });
}

async function alertTypes(token: string): Promise<string[]> {
  const resp = await api('/api/v1/alerts', { token });
  return ((await resp.json()) as { type: string }[]).map((a) => a.type);
}

describe('pain entries', () => {
  it('RBAC: only patients record; score range validated', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const cg = await login('caregiver@test.dev');
    const c1 = await login('clinician@test.dev');

    expect((await postPain(p1, 5)).status).toBe(201);
    expect((await postPain(cg, 5)).status).toBe(403);
    expect((await postPain(c1, 5)).status).toBe(403);
    expect((await postPain(p1, 11)).status).toBe(422);
  });

  it('score >= 8 fires a critical high_pain alert', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    await postPain(p1, 8);

    const resp = await api('/api/v1/alerts', { token: p1 });
    const alerts = (await resp.json()) as { type: string; severity: string }[];
    expect(alerts.some((a) => a.type === 'high_pain' && a.severity === 'critical')).toBe(true);
  });

  it('after - before >= 3 fires pain_increase', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sid = await postSession(p1, w.planItems[0]!);
    await postPain(p1, 2, 'before', sid);
    await postPain(p1, 6, 'after', sid);

    expect(await alertTypes(p1)).toContain('pain_increase');
  });

  it('delta below threshold → no pain_increase', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sid = await postSession(p1, w.planItems[0]!);
    await postPain(p1, 3, 'before', sid);
    await postPain(p1, 5, 'after', sid);

    expect(await alertTypes(p1)).not.toContain('pain_increase');
  });
});

describe('safety violation alerts', () => {
  it('>= 3 reps with violations fires safety_violations', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const resp = await api('/api/v1/sessions', {
      method: 'POST',
      token: p1,
      body: {
        plan_item_id: w.planItems[0],
        started_at: new Date().toISOString(),
        completed: true,
        rep_results: [0, 1, 2].map((i) => ({
          rep_index: i,
          peak_angle: 100.0,
          valid: false,
          violations: ['ROM_LIMIT'],
        })),
      },
    });
    expect(resp.status).toBe(201);
    expect(await alertTypes(p1)).toContain('safety_violations');
  });

  it('below threshold → no alert', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    await api('/api/v1/sessions', {
      method: 'POST',
      token: p1,
      body: {
        plan_item_id: w.planItems[0],
        started_at: new Date().toISOString(),
        completed: true,
        rep_results: [0, 1].map((i) => ({ rep_index: i, valid: false, violations: ['X'] })),
      },
    });
    expect(await alertTypes(p1)).not.toContain('safety_violations');
  });
});

describe('alerts scoping + acknowledge', () => {
  it('linked caregiver sees and acknowledges; patient and unlinked clinician cannot', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    const c2 = await login('clinician2@test.dev');
    const cg = await login('caregiver@test.dev');

    await postPain(p1, 9);
    const alerts = (await (await api('/api/v1/alerts', { token: p1 })).json()) as {
      id: string;
    }[];
    const alertId = alerts[0]!.id;

    expect(
      ((await (await api('/api/v1/alerts', { token: cg })).json()) as unknown[]).length,
    ).toBeGreaterThanOrEqual(1);
    const ack = await api(`/api/v1/alerts/${alertId}/acknowledge`, {
      method: 'POST',
      token: cg,
    });
    expect(ack.status).toBe(200);
    expect(
      ((await ack.json()) as { acknowledged_by: string | null }).acknowledged_by,
    ).not.toBeNull();

    expect(
      (await api(`/api/v1/alerts/${alertId}/acknowledge`, { method: 'POST', token: p1 })).status,
    ).toBe(403);
    expect(
      (await api(`/api/v1/alerts/${alertId}/acknowledge`, { method: 'POST', token: c2 })).status,
    ).toBe(403);

    expect(
      ((await (await api('/api/v1/alerts', { token: c1 })).json()) as unknown[]).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      (await (
        await api(`/api/v1/alerts?patient_id=${w.patient3}`, { token: c1 })
      ).json()) as unknown[],
    ).toEqual([]);
  });
});

describe('inactivity check', () => {
  it('admin-only, fires once, deduplicates while unacknowledged', async () => {
    const w = await seedWorld();
    const admin = await login('admin@test.dev');
    const p1 = await login('patient1@test.dev');

    // patient1's only completed session is 5 days old; patient2/3 have none
    // but were just created → only patient1 alerts.
    const now = new Date().toISOString();
    const old = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();
    await env.DB.prepare(
      `INSERT INTO sessions (id, patient_id, plan_item_id, started_at, ended_at, completed, summary, created_at, updated_at)
       VALUES (?, ?, ?, ?, NULL, 1, '{}', ?, ?)`,
    )
      .bind(crypto.randomUUID(), w.patient1, w.planItems[0], old, now, now)
      .run();

    expect(
      (await api('/api/v1/admin/check-inactivity', { method: 'POST', token: p1 })).status,
    ).toBe(403);

    const first = await api('/api/v1/admin/check-inactivity', { method: 'POST', token: admin });
    expect(first.status).toBe(200);
    expect(((await first.json()) as { alerts_created: number }).alerts_created).toBe(1);

    const second = await api('/api/v1/admin/check-inactivity', { method: 'POST', token: admin });
    expect(((await second.json()) as { alerts_created: number }).alerts_created).toBe(0);

    const alert = await env.DB.prepare('SELECT type FROM alerts WHERE patient_id = ?')
      .bind(w.patient1)
      .first<{ type: string }>();
    expect(alert?.type).toBe('inactivity');
  });
});
