/**
 * Streaming transport for the AI worker endpoints.
 *
 * `POST /api/v1/ai/chat`, `/ai/session-summary` and `/ai/clinician-brief`
 * answer with Server-Sent Events (`content-type: text/event-stream`):
 *
 *   event: meta      data: {"model": "..."}
 *   event: thinking  data: {"delta": "..."}          reasoning stream
 *   event: tool      data: {"id","name","status":"started"|"done","args","preview"}
 *   event: token     data: {"delta": "..."}          answer stream
 *   event: done      data: {"finish_reason", "text"?, "cached"?, "model"?}
 *   event: error     data: {"code","message"}
 *
 * React Native's built-in `fetch` never exposes a readable body, so this
 * module uses `expo/fetch` (Winter `fetch` backed by the native networking
 * stack) whose `response.body` is a real `ReadableStream<Uint8Array>`.
 * When the body is absent (web/tests/older runtimes) the whole payload is
 * read as text and fed through the same SSE parser, and a plain-JSON
 * legacy reply is degraded gracefully into one `token` + `done` pair.
 *
 * Cancellation: pass an `AbortSignal`; aborting rejects the pending read
 * and settles the returned promise with an `AbortError`-named error —
 * check with {@link isAbortError} to render a silent "stopped" state.
 */
import { fetch as expoFetch } from 'expo/fetch';

import {
  AI_TIMEOUT_MS,
  AiError,
  aiHeaders,
  aiUrl,
  normalizeFetchError,
  readAiError,
  type AiChatMessage,
} from './client';

// --- typed stream events ----------------------------------------------------

export type AiStreamEvent =
  | { type: 'meta'; model?: string }
  | { type: 'thinking'; delta: string }
  | {
      type: 'tool';
      id?: string;
      name: string;
      status: 'started' | 'done';
      args?: unknown;
      preview?: string;
    }
  | { type: 'token'; delta: string }
  | {
      type: 'done';
      finishReason?: string;
      /** Full text on cache hits (session-summary/clinician-brief). */
      text?: string;
      cached?: boolean;
      model?: string;
    }
  | { type: 'error'; code?: string; message?: string };

export type AiStreamEventHandler = (event: AiStreamEvent) => void;

export interface AiStreamOptions {
  /** Cancels the in-flight request/read — AbortController from the caller. */
  signal?: AbortSignal;
  /** Ceiling for the initial request (headers); default AI_TIMEOUT_MS. */
  timeoutMs?: number;
}

// --- incremental SSE parser --------------------------------------------------

/** One raw SSE dispatch: an `event:` name plus its joined `data:` payload. */
export interface SseBlock {
  event: string;
  data: string;
}

/**
 * Incremental Server-Sent-Events parser. Feed decoded text via `push()` —
 * lines may be split across chunks arbitrarily — and call `end()` once the
 * stream closes to flush the final (unterminated) event. Handles `CRLF`,
 * comment/heartbeat lines (`:`), `data:` with or without a leading space,
 * and multi-line `data:` fields (joined with `\n`).
 */
export function createSseParser() {
  let buffer = '';
  let eventName = 'message';
  let dataLines: string[] = [];

  const dispatch = (out: SseBlock[]): void => {
    if (dataLines.length === 0) {
      eventName = 'message';
      return;
    }
    out.push({ event: eventName, data: dataLines.join('\n') });
    eventName = 'message';
    dataLines = [];
  };

  const processLine = (raw: string, out: SseBlock[]): void => {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line === '') {
      dispatch(out);
      return;
    }
    if (line.startsWith(':')) return; // heartbeat / comment

    const colon = line.indexOf(':');
    let field: string;
    let value: string;
    if (colon === -1) {
      field = line;
      value = '';
    } else {
      field = line.slice(0, colon);
      value = line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
    }

    if (field === 'event') {
      eventName = value || 'message';
    } else if (field === 'data') {
      dataLines.push(value);
    }
    // `id:`/`retry:` and unknown fields are ignored per the SSE spec.
  };

  return {
    push(text: string): SseBlock[] {
      buffer += text;
      const out: SseBlock[] = [];
      let newline = buffer.indexOf('\n');
      while (newline >= 0) {
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        processLine(line, out);
        newline = buffer.indexOf('\n');
      }
      return out;
    },
    /** Flush the trailing partial line + any undispatched event. */
    end(): SseBlock[] {
      const out: SseBlock[] = [];
      if (buffer.length > 0) {
        processLine(buffer, out);
        buffer = '';
      }
      dispatch(out);
      return out;
    },
  };
}

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : undefined;

/**
 * Maps one raw SSE block to a typed {@link AiStreamEvent}. Also accepts the
 * `message`-default convention where the JSON payload itself carries
 * `{"type": "token", ...}`. Returns `null` for unknown events and malformed
 * JSON so a stray frame never kills the stream.
 */
export function decodeAiEvent(block: SseBlock): AiStreamEvent | null {
  const data = block.data.trim();
  if (data === '[DONE]') return { type: 'done' };

  let payload: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(data);
    if (typeof parsed === 'object' && parsed !== null) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    payload = null;
  }
  // Malformed frame — drop it rather than emitting a synthetic empty event.
  if (payload == null) return null;

  const name =
    block.event === 'message' && typeof payload?.type === 'string'
      ? (payload.type as string)
      : block.event;

  switch (name) {
    case 'meta':
      return { type: 'meta', model: asString(payload?.model) };
    case 'thinking':
      return { type: 'thinking', delta: asString(payload?.delta) ?? '' };
    case 'tool':
      return {
        type: 'tool',
        id: asString(payload?.id),
        name: asString(payload?.name) ?? 'tool',
        status: payload?.status === 'done' ? 'done' : 'started',
        args: payload?.args,
        preview: asString(payload?.preview),
      };
    case 'token':
      return { type: 'token', delta: asString(payload?.delta) ?? '' };
    case 'done':
      return {
        type: 'done',
        finishReason: asString(payload?.finish_reason ?? payload?.finishReason),
        text: asString(payload?.text),
        cached: payload?.cached === true,
        model: asString(payload?.model),
      };
    case 'error':
      return {
        type: 'error',
        code: asString(payload?.code),
        message: asString(payload?.message),
      };
    default:
      return null;
  }
}

// --- abort plumbing ----------------------------------------------------------

function abortError(): Error {
  const error = new Error('The AI request was aborted');
  error.name = 'AbortError';
  return error;
}

/** True when a settled error means "the user/timers cancelled", not a failure. */
export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

/**
 * Rejects as soon as `signal` aborts — used to interrupt a pending
 * `reader.read()` whose promise doesn't settle on its own in some runtimes.
 * `done()` detaches the listener once streaming finishes.
 */
function abortRace(signal: AbortSignal | undefined): {
  promise: Promise<never>;
  done: () => void;
} {
  let onAbort: (() => void) | undefined;
  const promise = new Promise<never>((_, reject) => {
    if (!signal) return;
    if (signal.aborted) {
      reject(abortError());
      return;
    }
    onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
  });
  // A late abort (after the stream already finished) must not surface as an
  // unhandled rejection — the Promise.race consumer keeps its own handler.
  void promise.catch(() => {});
  return {
    promise,
    done: () => {
      if (signal && onAbort) signal.removeEventListener('abort', onAbort);
    },
  };
}

// --- transport -----------------------------------------------------------------

interface StreamLikeResponse {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  body: ReadableStream<Uint8Array> | null;
  json(): Promise<unknown>;
  text(): Promise<string>;
}

/**
 * POST `body` to a streaming AI endpoint and dispatch each decoded
 * {@link AiStreamEvent} to `onEvent`, in wire order. The promise resolves
 * when the stream ends (or a `done`/`error` event arrives) and rejects with
 * {@link AiError} on HTTP/network failure or an `AbortError` on cancel.
 */
export async function streamAiText(
  path: string,
  body: unknown,
  onEvent: AiStreamEventHandler,
  options: AiStreamOptions = {},
): Promise<void> {
  const outer = options.signal;
  if (outer?.aborted) throw abortError();

  const headers = await aiHeaders('text/event-stream', true);

  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), options.timeoutMs ?? AI_TIMEOUT_MS);
  const onOuterAbort = () => timeout.abort();
  outer?.addEventListener('abort', onOuterAbort);

  let response: StreamLikeResponse;
  try {
    response = (await expoFetch(aiUrl(path), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: timeout.signal,
    })) as unknown as StreamLikeResponse;
  } catch (cause) {
    if (outer?.aborted) throw abortError();
    throw normalizeFetchError(cause);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuterAbort);
  }

  if (!response.ok) {
    throw await readAiError(response);
  }

  // Fallback path: no streaming body — read the payload whole and feed it
  // through the same parser (works on web and in tests).
  if (response.body == null) {
    const text = await response.text();
    if (emitLegacyJson(text, onEvent)) return;
    emitBlocks(consumeText(text), onEvent);
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  const parser = createSseParser();
  const interrupted = abortRace(outer);
  let terminal = false;

  const emit = (block: SseBlock): void => {
    if (terminal) return;
    const event = decodeAiEvent(block);
    if (event == null) return;
    onEvent(event);
    if (event.type === 'done' || event.type === 'error') terminal = true;
  };

  try {
    while (!terminal) {
      if (outer?.aborted) throw abortError();
      const { done, value } = await Promise.race([reader.read(), interrupted.promise]);
      if (value) {
        for (const block of parser.push(decoder.decode(value, { stream: true }))) emit(block);
      }
      if (done) break;
    }
    for (const block of parser.push(decoder.decode())) emit(block);
    for (const block of parser.end()) emit(block);
  } finally {
    interrupted.done();
    try {
      void reader.cancel();
    } catch {
      /* already closed */
    }
    try {
      reader.releaseLock();
    } catch {
      /* not held */
    }
  }
}

function consumeText(text: string): SseBlock[] {
  const parser = createSseParser();
  const blocks = parser.push(text);
  return [...blocks, ...parser.end()];
}

function emitBlocks(blocks: SseBlock[], onEvent: AiStreamEventHandler): void {
  let emitted = 0;
  for (const block of blocks) {
    const event = decodeAiEvent(block);
    if (event == null) continue;
    emitted += 1;
    onEvent(event);
    if (event.type === 'done' || event.type === 'error') return;
  }
  if (emitted === 0) throw new AiError(0, 'Empty AI stream');
}

/**
 * Legacy/edge fallback: if the body is a plain JSON payload (older worker,
 * proxy that buffered the SSE, or a non-standard success body), surface its
 * main text field as a single `token` + `done` pair. Returns false when the
 * text isn't JSON, letting the caller treat it as SSE instead.
 */
function emitLegacyJson(text: string, onEvent: AiStreamEventHandler): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const payload = JSON.parse(trimmed) as Record<string, unknown>;
    const content = asString(payload.reply) ?? asString(payload.summary) ?? asString(payload.text);
    if (content == null) return false;
    onEvent({ type: 'token', delta: content });
    onEvent({
      type: 'done',
      cached: payload.cached === true,
      model: asString(payload.model),
    });
    return true;
  } catch {
    return false;
  }
}

// --- endpoint wrappers ---------------------------------------------------------

/** Context window the coach sends (spec: keep the last 12 messages). */
export const AI_CHAT_HISTORY_LIMIT = 12;

/** POST /ai/chat — streams one coach turn (`thinking`→`tool`→`token`→`done`). */
export function streamChat(
  messages: AiChatMessage[],
  onEvent: AiStreamEventHandler,
  options: AiStreamOptions = {},
): Promise<void> {
  return streamAiText(
    '/api/v1/ai/chat',
    { messages: messages.slice(-AI_CHAT_HISTORY_LIMIT) },
    onEvent,
    options,
  );
}

/**
 * POST /ai/session-summary — streams the recap for one uploaded session.
 * Cache hits arrive as a single `token` with the full text plus `done`
 * carrying `{text, cached: true, model}`.
 */
export function streamSessionSummary(
  sessionId: string,
  onEvent: AiStreamEventHandler,
  options: AiStreamOptions = {},
): Promise<void> {
  return streamAiText('/api/v1/ai/session-summary', { session_id: sessionId }, onEvent, options);
}
