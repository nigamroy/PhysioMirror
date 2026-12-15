import { beforeEach, describe, expect, jest, test } from '@jest/globals';

import {
  createSseParser,
  decodeAiEvent,
  isAbortError,
  streamAiText,
  streamChat,
  type AiStreamEvent,
} from '../src/ai/stream';
import '../src/i18n';
import { resetMockStores } from '../jest-setup';

// expo/fetch is native-backed — replace it with a jest function that can
// hand back scripted ReadableStream bodies.
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
// eslint-disable-next-line import/first
import { fetch as expoFetch } from 'expo/fetch';

type ExpoFetchFn = (input: string, init?: unknown) => Promise<unknown>;
const expoFetchMock = expoFetch as unknown as jest.MockedFunction<ExpoFetchFn>;

const encoder = new TextEncoder();

/** Push-style ReadableStream the test can feed SSE chunks into. */
class ScriptedStream {
  controller!: ReadableStreamDefaultController<Uint8Array>;
  readonly stream = new ReadableStream<Uint8Array>({
    start: (controller) => {
      this.controller = controller;
    },
  });

  push(text: string): void {
    this.controller.enqueue(encoder.encode(text));
  }

  close(): void {
    this.controller.close();
  }
}

function sseResponse(script: ScriptedStream) {
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'text/event-stream' },
    body: script.stream,
    json: () => Promise.resolve({}),
    text: () => Promise.resolve(''),
  };
}

const collect = () => {
  const events: AiStreamEvent[] = [];
  return { events, onEvent: (e: AiStreamEvent) => events.push(e) };
};

beforeEach(() => {
  jest.restoreAllMocks();
  resetMockStores();
  expoFetchMock.mockReset();
});

// --- createSseParser ---------------------------------------------------------

describe('createSseParser', () => {
  test('parses a complete event block in one push', () => {
    const parser = createSseParser();
    const blocks = parser.push('event: token\ndata: {"delta":"hi"}\n\n');
    expect(blocks).toEqual([{ event: 'token', data: '{"delta":"hi"}' }]);
  });

  test('reassembles lines split arbitrarily across chunks', () => {
    const parser = createSseParser();
    const raw =
      'event: token\ndata: {"delta":"hello"}\n\nevent: done\ndata: {"finish_reason":"stop"}\n\n';
    const blocks = [
      ...parser.push(raw.slice(0, 7)),
      ...parser.push(raw.slice(7, 33)),
      ...parser.push(raw.slice(33)),
      ...parser.end(),
    ];
    expect(blocks.map((b) => b.event)).toEqual(['token', 'done']);
  });

  test('handles CRLF endings, comments and data without a space', () => {
    const parser = createSseParser();
    const blocks = [
      ...parser.push(':heartbeat\r\n'),
      ...parser.push('event:token\r\ndata:{"delta":"x"}\r\n\r\n'),
      ...parser.end(),
    ];
    expect(blocks).toEqual([{ event: 'token', data: '{"delta":"x"}' }]);
  });

  test('joins multi-line data fields with newlines', () => {
    const parser = createSseParser();
    const blocks = parser.push('event: token\ndata: one\ndata: two\n\n');
    expect(blocks[0]?.data).toBe('one\ntwo');
  });

  test('end() flushes a final event missing the trailing blank line', () => {
    const parser = createSseParser();
    parser.push('event: done\ndata: {"finish_reason":"stop"}\n');
    const blocks = parser.end();
    expect(blocks).toEqual([{ event: 'done', data: '{"finish_reason":"stop"}' }]);
  });
});

// --- decodeAiEvent -------------------------------------------------------------

describe('decodeAiEvent', () => {
  test('maps every wire event to its typed shape', () => {
    expect(decodeAiEvent({ event: 'meta', data: '{"model":"m1"}' })).toEqual({
      type: 'meta',
      model: 'm1',
    });
    expect(decodeAiEvent({ event: 'thinking', data: '{"delta":"hmm"}' })).toEqual({
      type: 'thinking',
      delta: 'hmm',
    });
    expect(
      decodeAiEvent({
        event: 'tool',
        data: '{"id":"t1","name":"get_todays_plan","status":"started","args":{"a":1}}',
      }),
    ).toEqual({
      type: 'tool',
      id: 't1',
      name: 'get_todays_plan',
      status: 'started',
      args: { a: 1 },
      preview: undefined,
    });
    expect(
      decodeAiEvent({
        event: 'tool',
        data: '{"id":"t1","name":"get_todays_plan","status":"done","preview":"3 items"}',
      }),
    ).toMatchObject({ type: 'tool', status: 'done', preview: '3 items' });
    expect(decodeAiEvent({ event: 'token', data: '{"delta":"Hi"}' })).toEqual({
      type: 'token',
      delta: 'Hi',
    });
    expect(
      decodeAiEvent({
        event: 'done',
        data: '{"finish_reason":"stop","text":"full","cached":true,"model":"m1"}',
      }),
    ).toEqual({ type: 'done', finishReason: 'stop', text: 'full', cached: true, model: 'm1' });
    expect(
      decodeAiEvent({ event: 'error', data: '{"code":"ai_unavailable","message":"down"}' }),
    ).toEqual({ type: 'error', code: 'ai_unavailable', message: 'down' });
  });

  test('treats data: [DONE] as a terminal done event', () => {
    expect(decodeAiEvent({ event: 'message', data: '[DONE]' })).toEqual({ type: 'done' });
  });

  test('supports payload-typed frames on the default message event', () => {
    expect(decodeAiEvent({ event: 'message', data: '{"type":"token","delta":"x"}' })).toEqual({
      type: 'token',
      delta: 'x',
    });
  });

  test('returns null for malformed JSON and unknown events', () => {
    expect(decodeAiEvent({ event: 'token', data: 'not json' })).toBeNull();
    expect(decodeAiEvent({ event: 'mystery', data: '{}' })).toBeNull();
  });
});

// --- streamAiText ---------------------------------------------------------------

describe('streamAiText', () => {
  const PATH = '/api/v1/ai/chat';

  test('streams events in wire order and resolves on done', async () => {
    const script = new ScriptedStream();
    script.push('event: meta\ndata: {"model":"m1"}\n\n');
    script.push('event: thinking\ndata: {"delta":"checking"}\n\n');
    script.push(
      'event: tool\ndata: {"id":"t1","name":"get_recent_sessions","status":"started"}\n\n',
    );
    script.push('event: token\ndata: {"delta":"Hello"}\n\n');
    script.push('event: done\ndata: {"finish_reason":"stop"}\n\n');
    script.close();
    expoFetchMock.mockResolvedValue(sseResponse(script));

    const { events, onEvent } = collect();
    await streamAiText(PATH, { messages: [] }, onEvent);

    expect(events.map((e) => e.type)).toEqual(['meta', 'thinking', 'tool', 'token', 'done']);
    expect(expoFetchMock).toHaveBeenCalledWith(
      expect.stringContaining(PATH),
      expect.objectContaining({ method: 'POST' }),
    );
  });

  test('reassembles JSON payloads split across body chunks', async () => {
    const script = new ScriptedStream();
    const frame = 'event: token\ndata: {"delta":"split me"}\n\nevent: done\ndata: {}\n\n';
    expoFetchMock.mockResolvedValue(sseResponse(script));

    const { events, onEvent } = collect();
    const pending = streamAiText(PATH, {}, onEvent);
    // Feed the same frame one byte at a time — the parser must not lose it.
    for (const char of frame) script.push(char);
    script.close();
    await pending;

    expect(events.map((e) => e.type)).toEqual(['token', 'done']);
    expect(events[0]).toEqual({ type: 'token', delta: 'split me' });
  });

  test('rejects with AiError carrying the worker error envelope on HTTP errors', async () => {
    expoFetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      headers: { get: () => 'application/json' },
      body: null,
      json: () => Promise.resolve({ error: { code: 'ai_unavailable' } }),
      text: () => Promise.resolve(''),
    });

    await expect(streamAiText(PATH, {}, () => {})).rejects.toMatchObject({
      name: 'AiError',
      status: 503,
      message: 'ai_unavailable',
    });
  });

  test('parses an SSE body delivered via response.text() when body is null', async () => {
    expoFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'text/event-stream' },
      body: null,
      json: () => Promise.resolve({}),
      text: () =>
        Promise.resolve(
          'event: token\ndata: {"delta":"all at once"}\n\nevent: done\ndata: {"cached":true}\n\n',
        ),
    });

    const { events, onEvent } = collect();
    await streamAiText(PATH, {}, onEvent);

    expect(events).toEqual([
      { type: 'token', delta: 'all at once' },
      { type: 'done', finishReason: undefined, text: undefined, cached: true, model: undefined },
    ]);
  });

  test('degrades a buffered JSON reply into one token + done pair', async () => {
    expoFetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      body: null,
      json: () => Promise.resolve({}),
      text: () => Promise.resolve('{"reply":"legacy answer","model":"m0"}'),
    });

    const { events, onEvent } = collect();
    await streamAiText(PATH, {}, onEvent);

    expect(events).toEqual([
      { type: 'token', delta: 'legacy answer' },
      { type: 'done', cached: false, model: 'm0' },
    ]);
  });

  test('aborting the signal rejects with an AbortError mid-stream', async () => {
    const script = new ScriptedStream();
    script.push('event: token\ndata: {"delta":"partial"}\n\n');
    expoFetchMock.mockResolvedValue(sseResponse(script));

    const controller = new AbortController();
    const { events, onEvent } = collect();
    const pending = streamAiText(PATH, {}, onEvent, { signal: controller.signal });

    // Let the first event land, then cancel while the reader waits.
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await pending.catch((e: unknown) => expect(isAbortError(e)).toBe(true));
    expect(events).toEqual([{ type: 'token', delta: 'partial' }]);
  });

  test('a pre-aborted signal fails before fetching', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      streamAiText(PATH, {}, () => {}, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(expoFetchMock).not.toHaveBeenCalled();
  });

  test('streamChat posts the last 12 messages to /ai/chat', async () => {
    const script = new ScriptedStream();
    script.push('event: done\ndata: {}\n\n');
    script.close();
    expoFetchMock.mockResolvedValue(sseResponse(script));

    const messages = Array.from({ length: 20 }, (_, i) => ({
      role: 'user' as const,
      content: `m${i}`,
    }));
    await streamChat(messages, () => {});

    const [, init] = expoFetchMock.mock.calls[0] as unknown as [
      string,
      { body: string; headers: Record<string, string> },
    ];
    const body = JSON.parse(init.body) as { messages: { content: string }[] };
    expect(body.messages).toHaveLength(12);
    expect(body.messages[0]?.content).toBe('m8');
    expect(init.headers.Accept).toBe('text/event-stream');
  });
});
