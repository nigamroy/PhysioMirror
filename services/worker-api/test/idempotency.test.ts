/** Idempotent upload dedupe — `client_request_id` on session + pain-entry
 * POSTs. Mirrors test_idempotency.py: a replayed body returns the
 * originally-created row (HTTP 200) instead of duplicating it. */

import { describe, expect, it } from 'vitest';
import { api, login, seedWorld, useFreshDb } from './helpers';

useFreshDb();

async function postSession(token: string, planItemId: string, crid?: string): Promise<Response> {
  return api('/api/v1/sessions', {
    method: 'POST',
    token,
    body: {
      plan_item_id: planItemId,
      started_at: new Date().toISOString(),
      completed: true,
      summary: { completedReps: 3 },
      rep_results: [{ rep_index: 0, peak_angle: 158.2, valid: true, violations: [] }],
      ...(crid !== undefined ? { client_request_id: crid } : {}),
    },
  });
}

async function postPain(token: string, body: Record<string, unknown>): Promise<Response> {
  return api('/api/v1/pain-entries', { method: 'POST', token, body });
}

async function listSessions(token: string): Promise<unknown[]> {
  const resp = await api('/api/v1/sessions', { token });
  return (await resp.json()) as unknown[];
}

async function listPainEntries(token: string): Promise<unknown[]> {
  const resp = await api('/api/v1/pain-entries', { token });
  return (await resp.json()) as unknown[];
}

describe('session idempotency', () => {
  it('same client_request_id → 201 then 200 with identical body, one row', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');

    const first = await postSession(p1, w.planItems[0]!, 'crid_sess_dup');
    expect(first.status).toBe(201);
    const out1 = await first.json();

    // Retry after an ambiguous timeout — same payload.
    const second = await postSession(p1, w.planItems[0]!, 'crid_sess_dup');
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(out1);

    expect((await listSessions(p1)).length).toBe(1);
  });

  it('different client_request_ids create separate rows', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');

    expect((await postSession(p1, w.planItems[0]!, 'crid_a')).status).toBe(201);
    expect((await postSession(p1, w.planItems[0]!, 'crid_b')).status).toBe(201);
    expect((await listSessions(p1)).length).toBe(2);
  });

  it('absent/null client_request_id always creates', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');

    expect((await postSession(p1, w.planItems[0]!)).status).toBe(201);
    expect((await postSession(p1, w.planItems[0]!)).status).toBe(201);
    expect((await listSessions(p1)).length).toBe(2);
  });

  it("another patient's client_request_id → 409, not a leak", async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const p2 = await login('patient2@test.dev');

    expect((await postSession(p1, w.planItems[0]!, 'crid_owned')).status).toBe(201);
    // patient2's own plan item doesn't exist; but even before the 404 check,
    // the dedupe lookup hits patient1's key → 409.
    expect((await postSession(p2, w.planItems[0]!, 'crid_owned')).status).toBe(409);
    expect((await listSessions(p1)).length).toBe(1);
  });
});

describe('pain-entry idempotency', () => {
  it('same client_request_id → 201 then 200 with identical body, one row', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const body = { timing: 'adhoc', score: 4, client_request_id: 'crid_pain_dup' };

    const first = await postPain(p1, body);
    expect(first.status).toBe(201);
    const out1 = await first.json();

    const second = await postPain(p1, body);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(out1);

    expect((await listPainEntries(p1)).length).toBe(1);
  });

  it('different client_request_ids create separate rows', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');

    expect(
      (await postPain(p1, { timing: 'adhoc', score: 4, client_request_id: 'crid_p1' })).status,
    ).toBe(201);
    expect(
      (await postPain(p1, { timing: 'adhoc', score: 4, client_request_id: 'crid_p2' })).status,
    ).toBe(201);
    expect((await listPainEntries(p1)).length).toBe(2);
  });

  it('absent/null client_request_id always creates', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');

    expect((await postPain(p1, { timing: 'before', score: 3 })).status).toBe(201);
    expect((await postPain(p1, { timing: 'after', score: 5 })).status).toBe(201);
    expect((await listPainEntries(p1)).length).toBe(2);
  });

  it("another patient's client_request_id → 409, not a leak", async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const p2 = await login('patient2@test.dev');

    expect(
      (await postPain(p1, { timing: 'adhoc', score: 4, client_request_id: 'crid_pain_owned' }))
        .status,
    ).toBe(201);
    expect(
      (await postPain(p2, { timing: 'adhoc', score: 4, client_request_id: 'crid_pain_owned' }))
        .status,
    ).toBe(409);
    expect((await listPainEntries(p1)).length).toBe(1);
  });
});
