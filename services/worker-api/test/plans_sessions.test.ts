/** Plans, exercise templates, sessions — mirrors test_plans_sessions.py. */

import { describe, expect, it } from 'vitest';
import { api, login, seedWorld, useFreshDb } from './helpers';

useFreshDb();

async function postSession(
  token: string,
  planItemId: string,
  repResults: unknown[] = [],
  completed = true,
): Promise<Response> {
  return api('/api/v1/sessions', {
    method: 'POST',
    token,
    body: {
      plan_item_id: planItemId,
      started_at: new Date().toISOString(),
      completed,
      summary: { completedReps: 3 },
      rep_results: repResults,
    },
  });
}

describe('exercise templates', () => {
  it('list + fetch by id and key + 404', async () => {
    const w = await seedWorld();
    const token = await login('patient1@test.dev');
    const list = await api('/api/v1/exercise-templates', { token });
    expect(list.status).toBe(200);
    const keys = ((await list.json()) as { key: string }[]).map((t) => t.key);
    expect(keys).toEqual(expect.arrayContaining(['seated_knee_extension', 'heel_slide']));

    const byId = await api(`/api/v1/exercise-templates/${w.templates['seated_knee_extension']}`, {
      token,
    });
    expect(byId.status).toBe(200);
    const byKey = await api('/api/v1/exercise-templates/seated_knee_extension', { token });
    expect(byKey.status).toBe(200);
    expect(((await byId.json()) as { id: string }).id).toBe(
      ((await byKey.json()) as { id: string }).id,
    );

    expect((await api('/api/v1/exercise-templates/nope', { token })).status).toBe(404);
  });
});

describe('plans', () => {
  it('create plan RBAC', async () => {
    const w = await seedWorld();
    const c1 = await login('clinician@test.dev');
    const c2 = await login('clinician2@test.dev');
    const cg = await login('caregiver@test.dev');
    const p2 = await login('patient2@test.dev');

    const body = {
      patient_id: w.patient2,
      start_date: '2026-09-16',
      status: 'active',
      items: [
        {
          exercise_template_id: w.templates['heel_slide'],
          side: 'left',
          sets: 2,
          reps: 10,
          frequency_per_day: 1,
          parameter_overrides: { minAngleDeg: 100 },
        },
      ],
    };

    expect((await api('/api/v1/plans', { method: 'POST', token: c1, body })).status).toBe(201);
    expect((await api('/api/v1/plans', { method: 'POST', token: c2, body })).status).toBe(403);
    expect((await api('/api/v1/plans', { method: 'POST', token: cg, body })).status).toBe(403);
    expect((await api('/api/v1/plans', { method: 'POST', token: p2, body })).status).toBe(403);
  });

  it('update plan + active plan scoping', async () => {
    const w = await seedWorld();
    const c1 = await login('clinician@test.dev');
    const c2 = await login('clinician2@test.dev');
    const cg = await login('caregiver@test.dev');
    const p1 = await login('patient1@test.dev');

    expect(
      (
        await api(`/api/v1/plans/${w.planId}`, {
          method: 'PUT',
          token: c2,
          body: { status: 'completed' },
        })
      ).status,
    ).toBe(403);

    const upd = await api(`/api/v1/plans/${w.planId}`, {
      method: 'PUT',
      token: c1,
      body: { end_date: '2026-12-31', status: 'active' },
    });
    expect(upd.status).toBe(200);
    expect(((await upd.json()) as { end_date: string }).end_date).toBe('2026-12-31');

    const active = await api('/api/v1/plans/active', { token: p1 });
    expect(active.status).toBe(200);
    const activeBody = (await active.json()) as { id: string; items: unknown[] };
    expect(activeBody.id).toBe(w.planId);
    expect(activeBody.items.length).toBe(2);

    // Staff must pass patient_id.
    expect((await api('/api/v1/plans/active', { token: cg })).status).toBe(422);
    expect((await api(`/api/v1/plans/active?patient_id=${w.patient1}`, { token: cg })).status).toBe(
      200,
    );
    expect((await api(`/api/v1/plans/active?patient_id=${w.patient2}`, { token: cg })).status).toBe(
      403,
    );
  });
});

describe('sessions', () => {
  it('only patients record sessions', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    const cg = await login('caregiver@test.dev');
    const item = w.planItems[0]!;

    const resp = await postSession(p1, item);
    expect(resp.status).toBe(201);
    expect(((await resp.json()) as { rep_results: unknown[] }).rep_results.length).toBe(0);

    expect((await postSession(c1, item)).status).toBe(403);
    expect((await postSession(cg, item)).status).toBe(403);
  });

  it("session against another patient's plan item → 404", async () => {
    const w = await seedWorld();
    const p2 = await login('patient2@test.dev');
    expect((await postSession(p2, w.planItems[0]!)).status).toBe(404);
  });

  it('session with rep_results round-trips', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const resp = await postSession(p1, w.planItems[0]!, [
      { rep_index: 0, peak_angle: 158.2, valid: true, violations: [] },
      { rep_index: 1, peak_angle: 150.0, valid: false, violations: ['TOO_FAST'] },
    ]);
    expect(resp.status).toBe(201);
    const body = (await resp.json()) as { rep_results: { violations: string[] }[] };
    expect(body.rep_results.length).toBe(2);
    expect(body.rep_results[1]!.violations).toEqual(['TOO_FAST']);
  });

  it('list sessions scoping + filters', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    const c2 = await login('clinician2@test.dev');
    const cg = await login('caregiver@test.dev');
    const admin = await login('admin@test.dev');

    await postSession(p1, w.planItems[0]!);
    await postSession(p1, w.planItems[1]!, [], false);

    expect(
      ((await (await api('/api/v1/sessions', { token: p1 })).json()) as unknown[]).length,
    ).toBe(2);
    expect((await api(`/api/v1/sessions?patient_id=${w.patient2}`, { token: p1 })).status).toBe(
      403,
    );

    expect(
      ((await (await api('/api/v1/sessions', { token: c1 })).json()) as unknown[]).length,
    ).toBe(2);
    expect(
      (await (
        await api(`/api/v1/sessions?patient_id=${w.patient3}`, { token: c1 })
      ).json()) as unknown[],
    ).toEqual([]);

    expect((await (await api('/api/v1/sessions', { token: c2 })).json()) as unknown[]).toEqual([]);
    expect(
      ((await (await api('/api/v1/sessions', { token: cg })).json()) as unknown[]).length,
    ).toBe(2);
    expect(
      ((await (await api('/api/v1/sessions', { token: admin })).json()) as unknown[]).length,
    ).toBe(2);

    expect(
      ((await (await api('/api/v1/sessions?completed=false', { token: p1 })).json()) as unknown[])
        .length,
    ).toBe(1);
    expect(
      (
        (await (
          await api(`/api/v1/sessions?plan_item_id=${w.planItems[1]}`, { token: p1 })
        ).json()) as unknown[]
      ).length,
    ).toBe(1);
  });

  it('get session by id — scoping + 404', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c2 = await login('clinician2@test.dev');
    const created = await postSession(p1, w.planItems[0]!);
    const sid = ((await created.json()) as { id: string }).id;

    expect((await api(`/api/v1/sessions/${sid}`, { token: p1 })).status).toBe(200);
    expect((await api(`/api/v1/sessions/${sid}`, { token: c2 })).status).toBe(403);
    expect((await api(`/api/v1/sessions/${crypto.randomUUID()}`, { token: p1 })).status).toBe(404);
  });
});
