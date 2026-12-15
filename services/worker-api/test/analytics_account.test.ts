/** Analytics + account self-service — mirrors test_analytics.py and test_account.py. */

import { describe, expect, it } from 'vitest';
import { env } from 'cloudflare:test';
import { api, login, seedWorld, useFreshDb } from './helpers';

useFreshDb();

async function postSession(
  token: string,
  planItemId: string,
  peak = 150.0,
  completed = true,
): Promise<string> {
  const resp = await api('/api/v1/sessions', {
    method: 'POST',
    token,
    body: {
      plan_item_id: planItemId,
      started_at: new Date().toISOString(),
      completed,
      rep_results: [
        { rep_index: 0, peak_angle: peak, valid: true, violations: [] },
        { rep_index: 1, peak_angle: peak + 5, valid: true, violations: [] },
      ],
    },
  });
  return ((await resp.json()) as { id: string }).id;
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

describe('analytics', () => {
  it('adherence: planned vs completed pct', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');

    await postSession(p1, w.planItems[0]!);
    await postSession(p1, w.planItems[1]!);

    // plan: starts today, no end → overlap 1 day; items freq 2+2 → planned 4.
    const resp = await api(`/api/v1/analytics/adherence?from=${today()}&to=${today()}`, {
      token: p1,
    });
    expect(resp.status).toBe(200);
    const body = (await resp.json()) as {
      planned_sessions: number;
      completed_sessions: number;
      adherence_pct: number;
    };
    expect(body.planned_sessions).toBe(4);
    expect(body.completed_sessions).toBe(2);
    expect(body.adherence_pct).toBe(50.0);

    expect(
      (
        await api(
          `/api/v1/analytics/adherence?patient_id=${w.patient1}&from=${today()}&to=${today()}`,
          { token: c1 },
        )
      ).status,
    ).toBe(200);
  });

  it('adherence: unlinked caregiver → 403', async () => {
    const w = await seedWorld();
    const cg = await login('caregiver@test.dev');
    const resp = await api(
      `/api/v1/analytics/adherence?patient_id=${w.patient2}&from=${today()}&to=${today()}`,
      { token: cg },
    );
    expect(resp.status).toBe(403);
  });

  it('rom-trend: per-session max peak angle series', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const cg = await login('caregiver@test.dev');
    const c2 = await login('clinician2@test.dev');

    await postSession(p1, w.planItems[0]!, 140.0);
    await postSession(p1, w.planItems[0]!, 155.0);

    const resp = await api(`/api/v1/analytics/rom-trend?plan_item_id=${w.planItems[0]}`, {
      token: p1,
    });
    expect(resp.status).toBe(200);
    const points = (await resp.json()) as { max_peak_angle: number }[];
    expect(points.length).toBe(2);
    expect(points[0]!.max_peak_angle).toBe(145.0);
    expect(points[1]!.max_peak_angle).toBe(160.0);

    expect(
      (await api(`/api/v1/analytics/rom-trend?plan_item_id=${w.planItems[0]}`, { token: cg }))
        .status,
    ).toBe(200);
    expect(
      (await api(`/api/v1/analytics/rom-trend?plan_item_id=${w.planItems[0]}`, { token: c2 }))
        .status,
    ).toBe(403);
  });

  it('pain-trend: chronological series; staff need patient_id', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    for (const score of [3, 4, 2]) {
      const resp = await api('/api/v1/pain-entries', {
        method: 'POST',
        token: p1,
        body: { timing: 'adhoc', score },
      });
      expect(resp.status).toBe(201);
    }

    const resp = await api('/api/v1/analytics/pain-trend', { token: p1 });
    expect(resp.status).toBe(200);
    expect(((await resp.json()) as { score: number }[]).map((p) => p.score)).toEqual([3, 4, 2]);

    expect((await api('/api/v1/analytics/pain-trend', { token: c1 })).status).toBe(422);
    expect(
      (await api(`/api/v1/analytics/pain-trend?patient_id=${w.patient1}`, { token: c1 })).status,
    ).toBe(200);
  });
});

describe('account', () => {
  it('consents are per-user', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const p2 = await login('patient2@test.dev');

    const resp = await api('/api/v1/consents', {
      method: 'POST',
      token: p1,
      body: { consent_type: 'data_processing', granted: true, version: '1.0' },
    });
    expect(resp.status).toBe(201);
    expect(((await resp.json()) as { consent_type: string }).consent_type).toBe('data_processing');

    expect(
      ((await (await api('/api/v1/consents', { token: p1 })).json()) as unknown[]).length,
    ).toBe(1);
    expect((await (await api('/api/v1/consents', { token: p2 })).json()) as unknown[]).toEqual([]);
  });

  it('export contains the caller own data', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    await api('/api/v1/sessions', {
      method: 'POST',
      token: p1,
      body: {
        plan_item_id: w.planItems[0],
        started_at: new Date().toISOString(),
        completed: true,
        rep_results: [{ rep_index: 0, peak_angle: 150.0, valid: true }],
      },
    });
    await api('/api/v1/pain-entries', {
      method: 'POST',
      token: p1,
      body: { timing: 'adhoc', score: 4 },
    });

    const resp = await api('/api/v1/me/export', { token: p1 });
    expect(resp.status).toBe(200);
    const data = (await resp.json()) as {
      user: { email: string };
      sessions: { rep_results: unknown[] }[];
      pain_entries: unknown[];
      plans: unknown[];
      care_links: { as_patient: unknown[] };
    };
    expect(data.user.email).toBe('patient1@test.dev');
    expect(data.sessions.length).toBe(1);
    expect(data.sessions[0]!.rep_results.length).toBe(1);
    expect(data.pain_entries.length).toBe(1);
    expect(data.plans.length).toBe(1);
    expect(data.care_links.as_patient.length).toBe(2);
  });

  it('delete cascades owned data and kills the token', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    await api('/api/v1/sessions', {
      method: 'POST',
      token: p1,
      body: {
        plan_item_id: w.planItems[0],
        started_at: new Date().toISOString(),
        completed: true,
      },
    });

    const resp = await api('/api/v1/me', { method: 'DELETE', token: p1 });
    expect(resp.status).toBe(204);

    const users = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?')
      .bind(w.patient1)
      .first<{ n: number }>();
    expect(users?.n).toBe(0);
    const sessions = await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE patient_id = ?')
      .bind(w.patient1)
      .first<{ n: number }>();
    expect(sessions?.n).toBe(0);
    const links = await env.DB.prepare('SELECT COUNT(*) AS n FROM care_links WHERE patient_id = ?')
      .bind(w.patient1)
      .first<{ n: number }>();
    expect(links?.n).toBe(0);

    expect((await api('/api/v1/auth/me', { token: p1 })).status).toBe(401);
  });
});
