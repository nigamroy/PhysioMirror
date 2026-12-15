import { afterEach, describe, expect, it, vi } from 'vitest';

import { createSseParser, streamClinicianBrief, type ClinicianBriefEvent } from '@/lib/ai';
import { ApiError } from '@/lib/client';

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** A 200 text/event-stream Response that emits `chunks` then closes. */
function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('createSseParser', () => {
  it('parses complete event blocks', () => {
    const parser = createSseParser();
    const messages = parser.push(sse('token', { delta: 'hi' }) + sse('done', { text: 'hi' }));
    expect(messages).toEqual([
      { event: 'token', data: '{"delta":"hi"}' },
      { event: 'done', data: '{"text":"hi"}' },
    ]);
  });

  it('buffers events split across chunk boundaries', () => {
    const parser = createSseParser();
    expect(parser.push('event: tok')).toEqual([]);
    expect(parser.push('en\ndata: {"delta":"He')).toEqual([]);
    const messages = parser.push('llo"}\n\nevent: done\nda');
    expect(messages).toEqual([{ event: 'token', data: '{"delta":"Hello"}' }]);
    expect(parser.push('ta: {}\n\n')).toEqual([{ event: 'done', data: '{}' }]);
  });

  it('does not emit until the blank-line terminator arrives', () => {
    const parser = createSseParser();
    expect(parser.push('event: token\ndata: {}')).toEqual([]);
    expect(parser.push('\n')).toEqual([]);
    expect(parser.push('\n')).toEqual([{ event: 'token', data: '{}' }]);
  });

  it('joins multi-line data fields with newlines', () => {
    const parser = createSseParser();
    const messages = parser.push('event: token\ndata: {"a":1,\ndata: "b":2}\n\n');
    expect(messages).toEqual([{ event: 'token', data: '{"a":1,\n"b":2}' }]);
  });

  it('handles CRLF line endings', () => {
    const parser = createSseParser();
    const messages = parser.push('event: token\r\ndata: {"delta":"x"}\r\n\r\n');
    expect(messages).toEqual([{ event: 'token', data: '{"delta":"x"}' }]);
  });

  it('ignores comment lines and events without data', () => {
    const parser = createSseParser();
    const messages = parser.push(': keep-alive\n\nevent: ping\n\nevent: token\ndata: {}\n\n');
    expect(messages).toEqual([{ event: 'token', data: '{}' }]);
  });

  it('defaults the event name to "message" when none is given', () => {
    const parser = createSseParser();
    expect(parser.push('data: {}\n\n')).toEqual([{ event: 'message', data: '{}' }]);
  });

  it('flush() emits a trailing event without a final blank line', () => {
    const parser = createSseParser();
    expect(parser.push('event: done\ndata: {"text":"t"}')).toEqual([]);
    expect(parser.flush()).toEqual([{ event: 'done', data: '{"text":"t"}' }]);
    expect(parser.flush()).toEqual([]);
  });
});

describe('streamClinicianBrief', () => {
  it('streams token deltas and resolves with the done payload', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          sseResponse([
            sse('meta', { model: 'brief-v1' }),
            sse('thinking', { delta: 'reasoning' }),
            sse('tool', { id: 't1', name: 'recent_sessions', status: 'running' }),
            sse('token', { delta: 'Adherence ' }),
            sse('token', { delta: 'is strong.' }),
            sse('done', { finish_reason: 'stop', text: 'Adherence is strong.', model: 'brief-v1' }),
          ]),
        ),
      ),
    );

    const tokens: string[] = [];
    const events: string[] = [];
    const done = await streamClinicianBrief('p-1', {
      token: 'tok',
      onToken: (d) => tokens.push(d),
      onEvent: (e: ClinicianBriefEvent) => events.push(e.type),
    });

    expect(tokens).toEqual(['Adherence ', 'is strong.']);
    expect(events).toEqual(['meta', 'thinking', 'tool', 'token', 'token', 'done']);
    expect(done).toEqual({
      finish_reason: 'stop',
      text: 'Adherence is strong.',
      model: 'brief-v1',
    });

    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:8000/api/v1/ai/clinician-brief');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ patient_id: 'p-1' });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok');
  });

  it('handles events split mid-JSON across network chunks', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          sseResponse([
            'event: token\nda',
            'ta: {"delta":"Hel',
            'lo"}\n\nevent: done\ndata: {}\n\n',
          ]),
        ),
      ),
    );
    const tokens: string[] = [];
    const done = await streamClinicianBrief('p-1', { onToken: (d) => tokens.push(d) });
    expect(tokens).toEqual(['Hello']);
    expect(done).toEqual({});
  });

  it('delivers an error event via onEvent and resolves null', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          sseResponse([
            sse('token', { delta: 'partial' }),
            sse('error', { code: 'model_error', message: 'upstream exploded' }),
          ]),
        ),
      ),
    );
    let errorEvent: ClinicianBriefEvent | null = null;
    const done = await streamClinicianBrief('p-1', {
      onEvent: (e) => {
        if (e.type === 'error') errorEvent = e;
      },
    });
    expect(done).toBeNull();
    expect(errorEvent).not.toBeNull();
    expect(errorEvent!.data).toEqual({ code: 'model_error', message: 'upstream exploded' });
  });

  it('throws ApiError with the status on HTTP failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          new Response(JSON.stringify({ detail: 'model unavailable' }), { status: 503 }),
        ),
      ),
    );
    await expect(streamClinicianBrief('p-1', { token: 't' })).rejects.toMatchObject({
      name: 'ApiError',
      status: 503,
      message: 'model unavailable',
    });
    await expect(streamClinicianBrief('p-1', { token: 't' })).rejects.toBeInstanceOf(ApiError);
  });

  it('throws ApiError(0) when the network is unreachable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))),
    );
    await expect(streamClinicianBrief('p-1')).rejects.toMatchObject({
      name: 'ApiError',
      status: 0,
    });
  });

  it('rejects with AbortError when the signal fires', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_input: unknown, init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError')),
            );
          }),
      ),
    );
    const controller = new AbortController();
    const promise = streamClinicianBrief('p-1', { token: 't', signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });
});
