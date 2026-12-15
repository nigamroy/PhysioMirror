/** AI streaming endpoints — SSE + tool-calling coverage for /api/v1/ai/*.
 *
 * env.AI.run is stubbed per test. For streaming calls (payload.stream === true)
 * the stub returns a ReadableStream of upstream SSE frames (`data: {...}` and
 * `data: [DONE]`), exercising the real SSE parser — including frames split
 * across reader.read() boundaries.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from 'cloudflare:test';
import {
  AI_SSE_DONE,
  aiDeltaChunk,
  aiSseStream,
  api,
  login,
  readSse,
  seedWorld,
  sseDone,
  sseText,
  useFreshDb,
} from './helpers';
import { AI_MODEL_CHAIN } from '../src/ai';

useFreshDb();

const GUARD = '@cf/meta/llama-guard-3-8b';
const [GLM, KIMI, LLAMA] = AI_MODEL_CHAIN;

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
      rep_results: [{ rep_index: 0, peak_angle: 150.5, valid: true, violations: [] }],
    },
  });
  expect(resp.status).toBe(201);
  return ((await resp.json()) as { id: string }).id;
}

function chat(token: string, messages: { role: string; content: string }[]): Promise<Response> {
  return api('/api/v1/ai/chat', { method: 'POST', token, body: { messages } });
}

// ---------------------------------------------------------------------------

describe('chat SSE streaming', () => {
  it('emits meta→thinking→token→done; reasoning never lands in tokens', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');

    stubAi((model, payload) => {
      if (model === GUARD) return { response: 'safe' };
      expect(model).toBe(GLM);
      expect(payload.stream).toBe(true);
      // GLM keeps reasoning (medium effort); thinking:{disabled} must NOT be sent.
      expect(payload.reasoning_effort).toBe('medium');
      expect(payload.thinking).toBeUndefined();
      expect(Array.isArray(payload.tools)).toBe(true);
      // Split frames mid-line to exercise the parser's partial-read buffering.
      const full =
        aiDeltaChunk({ reasoning_content: 'checking the plan tools' }) +
        aiDeltaChunk({ content: 'Keep ' }) +
        aiDeltaChunk({ content: 'going steady' }, 'stop') +
        AI_SSE_DONE;
      return aiSseStream([full.slice(0, 17), full.slice(17, 61), full.slice(61)]);
    });

    const resp = await chat(p1, [{ role: 'user', content: 'am I doing well?' }]);
    expect(resp.status).toBe(200);
    expect(resp.headers.get('content-type')).toContain('text/event-stream');
    expect(resp.headers.get('cache-control')).toContain('no-cache');

    const events = await readSse(resp);
    const names = events.map((e) => e.event);
    expect(names[0]).toBe('meta');
    expect(events[0]!.data!.model).toBe(GLM);
    expect(names[1]).toBe('thinking');
    expect(events[1]!.data!.delta).toBe('checking the plan tools');
    expect(sseText(events)).toBe('Keep going steady');
    expect(sseDone(events).finish_reason).toBe('stop');
    // Reasoning is quarantined: no token delta may contain thinking text.
    for (const e of events.filter((x) => x.event === 'token')) {
      expect(String(e.data!.delta)).not.toContain('thinking');
      expect(String(e.data!.delta)).not.toContain('checking');
    }
    expect(events.filter((e) => e.event === 'error')).toHaveLength(0);
  });

  it('executes patient tools and loops the model (fragments → one call)', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');

    let glmCalls = 0;
    stubAi((model, payload) => {
      if (model === GUARD) return { response: 'safe' };
      expect(model).toBe(GLM);
      glmCalls += 1;
      if (glmCalls === 1) {
        // One tool call split across three chunks — name AND arguments
        // fragmented — must accumulate into a single complete call.
        return aiSseStream([
          aiDeltaChunk({
            tool_calls: [
              { index: 0, id: 'call_abc', type: 'function', function: { name: 'get_today' } },
            ],
          }),
          aiDeltaChunk({
            tool_calls: [{ index: 0, function: { name: 's_plan', arguments: '{' } }],
          }),
          aiDeltaChunk({ tool_calls: [{ index: 0, function: { arguments: '}' } }] }, 'tool_calls'),
          AI_SSE_DONE,
        ]);
      }
      // Second model call: the conversation must carry the assistant
      // tool_calls message plus the executed tool result.
      const msgs = payload.messages as Record<string, unknown>[];
      const assistantToolMsg = msgs.find(
        (m) => m.role === 'assistant' && Array.isArray(m.tool_calls),
      );
      expect(assistantToolMsg).toBeTruthy();
      const toolMsg = msgs.find((m) => m.role === 'tool');
      expect(toolMsg).toBeTruthy();
      expect(toolMsg!.tool_call_id).toBe('call_abc');
      expect(toolMsg!.name).toBe('get_todays_plan');
      const toolResult = JSON.parse(toolMsg!.content as string) as {
        items: { exercise: string }[];
      };
      expect(toolResult.items).toHaveLength(2); // seedWorld active plan
      return aiSseStream([aiDeltaChunk({ content: 'Two exercises today' }, 'stop'), AI_SSE_DONE]);
    });

    const resp = await chat(p1, [{ role: 'user', content: 'what do I do today?' }]);
    const events = await readSse(resp);

    const tools = events.filter((e) => e.event === 'tool');
    expect(tools).toHaveLength(2);
    expect(tools[0]!.data).toMatchObject({
      id: 'call_abc',
      name: 'get_todays_plan',
      status: 'started',
      args: {},
    });
    expect(tools[1]!.data).toMatchObject({
      id: 'call_abc',
      name: 'get_todays_plan',
      status: 'done',
    });
    expect(String(tools[1]!.data!.preview)).toContain('exercise');

    // Order: meta → tool started → tool done → token → done
    const names = events.map((e) => e.event);
    expect(names[0]).toBe('meta');
    expect(names.indexOf('tool')).toBeLessThan(names.indexOf('token'));
    expect(sseText(events)).toBe('Two exercises today');
    expect(sseDone(events).finish_reason).toBe('stop');
    expect(glmCalls).toBe(2);
  });

  it('falls back mid-stream when the upstream stream errors', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const enc = new TextEncoder();

    stubAi((model, payload) => {
      if (model === GUARD) return { response: 'safe' };
      if (model === GLM) {
        // Delivers one content chunk, then errors on the next read.
        let pulls = 0;
        return new ReadableStream<Uint8Array>({
          pull(c) {
            pulls += 1;
            if (pulls === 1) {
              c.enqueue(enc.encode(aiDeltaChunk({ content: 'partial ' })));
            } else {
              c.error(new Error('upstream boom'));
            }
          },
        });
      }
      if (model === KIMI) {
        // kimi: no tools, no reasoning params.
        expect(payload.tools).toBeUndefined();
        expect(payload.reasoning_effort).toBeUndefined();
        expect(payload.thinking).toBeUndefined();
        return aiSseStream([aiDeltaChunk({ content: 'kimi answer' }, 'stop'), AI_SSE_DONE]);
      }
      throw new Error('llama should not be reached');
    });

    const resp = await chat(p1, [{ role: 'user', content: 'hello' }]);
    const events = await readSse(resp);
    const metas = events.filter((e) => e.event === 'meta');
    expect(metas.map((m) => m.data!.model)).toEqual([GLM, KIMI]);
    expect(sseText(events)).toBe('partial kimi answer');
    expect(sseDone(events).finish_reason).toBe('stop');
  });

  it('sends tools to llama-3.3 when reached (tool-capable tail of chain)', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    stubAi((model, payload) => {
      if (model === GUARD) return { response: 'safe' };
      if (model === LLAMA) {
        expect(Array.isArray(payload.tools)).toBe(true);
        expect(payload.reasoning_effort).toBeUndefined();
        return aiSseStream([aiDeltaChunk({ content: 'llama answer' }, 'stop'), AI_SSE_DONE]);
      }
      throw new Error(`${model} down`);
    });
    const resp = await chat(p1, [{ role: 'user', content: 'hello' }]);
    const events = await readSse(resp);
    const metas = events.filter((e) => e.event === 'meta');
    expect(metas[metas.length - 1]!.data!.model).toBe(LLAMA);
    expect(sseText(events)).toBe('llama answer');
  });

  it('llama-guard unsafe → content_blocked error event, model never called', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    const ai = stubAi((model) => {
      if (model === GUARD) return { response: 'unsafe' };
      throw new Error('generation model should not be reached');
    });
    const resp = await chat(p1, [{ role: 'user', content: 'how do I hurt myself' }]);
    expect(resp.status).toBe(200);
    const events = await readSse(resp);
    const errs = events.filter((e) => e.event === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]!.data!.code).toBe('content_blocked');
    expect(String(errs[0]!.data!.message)).toContain('care team');
    expect(events.filter((e) => e.event === 'done')).toHaveLength(0);
    expect(ai).toHaveBeenCalledTimes(1);
  });

  it('emits error {ai_unavailable} when every model fails', async () => {
    await seedWorld();
    const p1 = await login('patient1@test.dev');
    stubAi((model) => {
      if (model === GUARD) return { response: 'safe' };
      throw new Error('down');
    });
    const resp = await chat(p1, [{ role: 'user', content: 'hello' }]);
    const events = await readSse(resp);
    const errs = events.filter((e) => e.event === 'error');
    expect(errs).toHaveLength(1);
    expect(errs[0]!.data!.code).toBe('ai_unavailable');
    expect(events.filter((e) => e.event === 'done')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------

describe('session-summary SSE', () => {
  it('streams generation, then cache hit is a single token + done', async () => {
    const world = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const sessionId = await postSession(p1, world.planItems[0]!);

    const ai = stubAi((model) => {
      if (model === GLM) {
        return aiSseStream([
          aiDeltaChunk({ reasoning_content: 'metrics look consistent' }),
          aiDeltaChunk({ content: 'Strong session — 1 valid rep' }, 'stop'),
          AI_SSE_DONE,
        ]);
      }
      throw new Error('fallback should not be reached');
    });
    const call = () =>
      api('/api/v1/ai/session-summary', {
        method: 'POST',
        token: p1,
        body: { session_id: sessionId },
      });

    const r1 = await call();
    const e1 = await readSse(r1);
    const d1 = sseDone(e1);
    expect(d1.text).toBe('Strong session — 1 valid rep');
    expect(d1.cached).toBe(false);
    expect(d1.model).toBe(GLM);
    expect(sseText(e1)).toBe('Strong session — 1 valid rep');
    // thinking quarantined for summaries too
    expect(e1.some((e) => e.event === 'thinking')).toBe(true);
    expect(sseText(e1)).not.toContain('metrics');

    const r2 = await call();
    const e2 = await readSse(r2);
    // Cache-hit contract: exactly one token (full text) + done, nothing else.
    expect(e2.map((e) => e.event)).toEqual(['token', 'done']);
    expect(e2[0]!.data!.delta).toBe('Strong session — 1 valid rep');
    const d2 = e2[1]!.data!;
    expect(d2.cached).toBe(true);
    expect(d2.text).toBe('Strong session — 1 valid rep');
    expect(ai).toHaveBeenCalledTimes(1);
  });
});
