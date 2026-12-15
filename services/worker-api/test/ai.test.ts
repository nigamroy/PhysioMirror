/** AI endpoints — /api/v1/ai/*.
 *
 * env.AI is the pool's local Ai binding (remoteBindings: false in
 * vitest.config.ts — no remote proxy session). env.AI.run is replaced with a
 * per-test stub; the object reference is shared with the worker env so the
 * stub propagates through SELF.fetch.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import { api, login, readSse, seedWorld, sseDone, sseText, useFreshDb } from './helpers';
import { AI_MODEL_CHAIN } from '../src/ai';

useFreshDb();

type AiRun = (
  model: string,
  payload: Record<string, unknown>,
  options?: unknown,
) => Promise<unknown>;

/** Replace env.AI.run for this test; returns the stub for assertions. */
function stubAi(
  impl: (model: string, payload: Record<string, unknown>) => unknown | Promise<unknown>,
) {
  const fn = vi.fn<AiRun>(async (model, payload) => impl(model, payload));
  (env.AI as { run: AiRun }).run = fn;
  return fn;
}

beforeEach(() => {
  // env.AI is shared across tests — reset to a loud default so a forgotten
  // stub surfaces instead of leaking the previous test's behavior.
  stubAi(() => {
    throw new Error('AI stub not configured for this test');
  });
});

async function postSession(token: string, planItemId: string): Promise<string> {
  const resp = await api('/api/v1/sessions', {
    method: 'POST',
    token,
    body: {
      plan_item_id: planItemId,
      started_at: new Date().toISOString(),
      ended_at: new Date(Date.now() + 600_000).toISOString(),
      completed: true,
      rep_results: [
        { rep_index: 0, peak_angle: 150.5, valid: true, violations: [] },
        { rep_index: 1, peak_angle: 158.0, valid: true, violations: ['depth'] },
      ],
    },
  });
  expect(resp.status).toBe(201);
  return ((await resp.json()) as { id: string }).id;
}

async function summary(token: string, sessionId: string): Promise<Response> {
  return api('/api/v1/ai/session-summary', {
    method: 'POST',
    token,
    body: { session_id: sessionId },
  });
}

// ---------------------------------------------------------------------------

describe('auth + scoping', () => {
  it('requires authentication on all AI endpoints', async () => {
    const paths: [string, unknown][] = [
      ['/api/v1/ai/session-summary', { session_id: crypto.randomUUID() }],
      ['/api/v1/ai/chat', { messages: [{ role: 'user', content: 'hi' }] }],
      ['/api/v1/ai/motivation', { locale: 'en' }],
      ['/api/v1/ai/clinician-brief', { patient_id: crypto.randomUUID() }],
    ];
    for (const [path, body] of paths) {
      expect((await api(path, { method: 'POST', body })).status).toBe(401);
    }
    expect((await api('/api/v1/ai/insights')).status).toBe(401);
  });

  it('patient-only endpoints reject clinician/caregiver', async () => {
    await seedWorld();
    const c1 = await login('clinician@test.dev');
    const cg = await login('caregiver@test.dev');
    for (const token of [c1, cg]) {
      expect((await api('/api/v1/ai/insights', { token })).status).toBe(403);
      expect(
        (
          await api('/api/v1/ai/chat', {
            method: 'POST',
            token,
            body: { messages: [{ role: 'user', content: 'hi' }] },
          })
        ).status,
      ).toBe(403);
      expect(
        (await api('/api/v1/ai/motivation', { method: 'POST', token, body: { locale: 'en' } }))
          .status,
      ).toBe(403);
    }
  });

  it("session-summary: patient cannot summarize another patient's session", async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const p2 = await login('patient2@test.dev');
    const sessionId = await postSession(p1, w.planItems[0]!);
    expect((await summary(p2, sessionId)).status).toBe(403);
    expect((await summary(p2, crypto.randomUUID())).status).toBe(404);
  });

  it('session-summary: linked clinician can summarize; unlinked cannot', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    const c2 = await login('clinician2@test.dev');
    const sessionId = await postSession(p1, w.planItems[0]!);
    stubAi(() => ({ response: 'Good session, knee range is improving.' }));

    expect((await summary(c1, sessionId)).status).toBe(200);
    expect((await summary(c2, sessionId)).status).toBe(403);
  });

  it('clinician-brief: patient/caregiver 403, unlinked clinician 403', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const cg = await login('caregiver@test.dev');
    const c2 = await login('clinician2@test.dev');
    const brief = (token: string) =>
      api('/api/v1/ai/clinician-brief', {
        method: 'POST',
        token,
        body: { patient_id: w.patient1 },
      });
    expect((await brief(p1)).status).toBe(403);
    expect((await brief(cg)).status).toBe(403);
    expect((await brief(c2)).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------

describe('session-summary', () => {
  it('generates a summary, records the model, caches per session', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sessionId = await postSession(p1, world.planItems[0]!);
    await api('/api/v1/pain-entries', {
      method: 'POST',
      token: p1,
      body: { session_id: sessionId, timing: 'before', score: 4 },
    });

    const ai = stubAi(() => ({ response: 'Solid knee-extension work — keep it up.' }));
    const r1 = await summary(p1, sessionId);
    expect(r1.status).toBe(200);
    expect(r1.headers.get('content-type')).toContain('text/event-stream');
    const d1 = sseDone(await readSse(r1));
    expect(d1.text).toBe('Solid knee-extension work — keep it up.');
    expect(d1.model).toBe('@cf/zai-org/glm-5.3-flash');
    expect(d1.cached).toBe(false);
    expect(typeof d1.generated_at).toBe('string');
    expect(ai).toHaveBeenCalledTimes(1);

    // Second call — cached row, no model call.
    const r2 = await summary(p1, sessionId);
    const d2 = sseDone(await readSse(r2));
    expect(d2.cached).toBe(true);
    expect(d2.text).toBe(d1.text);
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it('falls back through the model chain on per-model failure', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sessionId = await postSession(p1, world.planItems[0]!);

    const ai = stubAi((model) => {
      if (model === '@cf/zai-org/glm-5.3-flash') throw new Error('glm down');
      if (model === '@cf/moonshotai/kimi-k2.7-code') return { response: 'kimi says hi' };
      throw new Error('llama down');
    });
    const resp = await summary(p1, sessionId);
    expect(resp.status).toBe(200);
    const done = sseDone(await readSse(resp));
    expect(done.model).toBe('@cf/moonshotai/kimi-k2.7-code');
    expect(done.text).toBe('kimi says hi');
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it('falls through when glm returns only reasoning_content (never leaked to users)', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sessionId = await postSession(p1, world.planItems[0]!);
    const ai = stubAi((model: string) =>
      model === AI_MODEL_CHAIN[0]
        ? { choices: [{ message: { content: '', reasoning_content: 'draft chain-of-thought' } }] }
        : { choices: [{ message: { content: 'clean answer' } }] },
    );
    const resp = await summary(p1, sessionId);
    const done = sseDone(await readSse(resp));
    expect(done.text).toBe('clean answer');
    expect(done.text).not.toContain('chain-of-thought');
    expect(ai).toHaveBeenCalledTimes(2);
  });

  it('emits error {ai_unavailable} when every model fails (in-band 503)', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sessionId = await postSession(p1, world.planItems[0]!);
    stubAi(() => {
      throw new Error('all down');
    });
    const resp = await summary(p1, sessionId);
    // SSE transport: status is already committed to 200 once streaming
    // begins, so chain exhaustion arrives as a terminal 'error' event.
    expect(resp.status).toBe(200);
    const events = await readSse(resp);
    const errs = events.filter((e) => e.event === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]!.data!.code).toBe('ai_unavailable');
  });
});

// ---------------------------------------------------------------------------

describe('chat', () => {
  it('returns a reply; caps messages to the last 12', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    let seen: { role: string; content: string }[] = [];
    stubAi((_model, payload) => {
      seen = (payload.messages as { role: string; content: string }[]).filter(
        (m) => m.role !== 'system',
      );
      return { response: `got ${seen.length} turns` };
    });
    const messages = Array.from({ length: 15 }, (_, i) => ({
      role: i % 2 === 0 ? ('user' as const) : ('assistant' as const),
      content: `turn-${i}`,
    }));
    const resp = await api('/api/v1/ai/chat', {
      method: 'POST',
      token: p1,
      body: { messages },
    });
    expect(resp.status).toBe(200);
    const events = await readSse(resp);
    const metas = events.filter((e) => e.event === 'meta');
    expect(metas[metas.length - 1]!.data!.model).toBe('@cf/zai-org/glm-5.3-flash');
    expect(sseText(events)).toBe('got 12 turns');
    expect(sseDone(events).finish_reason).toBe('stop');
    expect(seen.length).toBe(12);
    expect(seen[0]!.content).toBe('turn-3'); // oldest kept turn
  });

  it('llama-guard unsafe → content_blocked error event, still 200', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const ai = stubAi((model) => {
      if (model === '@cf/meta/llama-guard-3-8b') return { response: 'unsafe' };
      throw new Error('chat model should not be reached');
    });
    const resp = await api('/api/v1/ai/chat', {
      method: 'POST',
      token: p1,
      body: { messages: [{ role: 'user', content: 'how do I hurt myself' }] },
    });
    expect(resp.status).toBe(200);
    const events = await readSse(resp);
    const errs = events.filter((e) => e.event === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]!.data!.code).toBe('content_blocked');
    expect(String(errs[0]!.data!.message)).toContain('care team');
    expect(ai).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------

describe('motivation + insights + clinician-brief', () => {
  it('motivation: localized line, cached 1h per patient+locale', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const ai = stubAi(() => ({ response: 'Har ek rep ginati hai.' }));
    const call = () =>
      api('/api/v1/ai/motivation', { method: 'POST', token: p1, body: { locale: 'hi' } });
    const b1 = (await (await call()).json()) as { message: string; model: string };
    expect(b1.message).toBe('Har ek rep ginati hai.');
    await call();
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it('insights: returns structured insights, cached per patient+locale', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    await postSession(p1, world.planItems[0]!);
    const ai = stubAi(() => ({
      response: JSON.stringify({
        insights: [
          { title: 'Great consistency', body: 'You trained 3 days this week.' },
          { title: 'Knee range improving', body: 'Peak angle is up 8 degrees.' },
        ],
      }),
    }));
    const call = () => api('/api/v1/ai/insights?locale=en', { token: p1 });
    const r1 = await call();
    expect(r1.status).toBe(200);
    const b1 = (await r1.json()) as { insights: { title: string; body: string }[]; model: string };
    expect(b1.insights).toHaveLength(2);
    expect(b1.insights[0]!.title).toBe('Great consistency');
    await call();
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it('clinician-brief: linked clinician gets a draft brief, cached 1h', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    await postSession(p1, world.planItems[0]!);
    const ai = stubAi(() => ({
      response: '- Adherence 50%\n- ROM improving\n- 1 warning alert open',
    }));
    const call = () =>
      api('/api/v1/ai/clinician-brief', {
        method: 'POST',
        token: c1,
        body: { patient_id: world.patient1 },
      });
    const r1 = await call();
    expect(r1.status).toBe(200);
    const d1 = sseDone(await readSse(r1));
    expect(String(d1.text)).toContain('Adherence');
    expect(d1.cached).toBe(false);
    await call();
    expect(ai).toHaveBeenCalledTimes(1);
  });
});
