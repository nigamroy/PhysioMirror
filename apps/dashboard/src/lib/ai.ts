/**
 * Streaming client for the AI clinician brief.
 *
 * `POST /api/v1/ai/clinician-brief` answers `text/event-stream` (SSE) with
 * the event sequence `meta` → `thinking`/`tool` progress → `token` deltas
 * → `done` (or `error`). A cache hit emits a single `token` carrying the
 * full text followed by `done`.
 *
 * The parser below is incremental: SSE frames can be split at any byte
 * boundary across network chunks, so raw text is buffered until a blank
 * line terminates an event. Consumers get typed callbacks rather than the
 * wire format.
 */
import { API_BASE_URL } from './api';
import { ApiError } from './client';

const V1 = '/api/v1';

/** Payload of the `meta` event (stream header). */
export interface BriefMeta {
  model?: string;
}

/** Payload of `thinking` and `token` events (incremental text). */
export interface BriefDelta {
  delta?: string;
}

/** Payload of `tool` events (tool-call progress). */
export interface BriefTool {
  id?: string;
  name?: string;
  status?: string;
}

/** Payload of the `done` event — the authoritative final result. */
export interface BriefDone {
  finish_reason?: string;
  text?: string;
  cached?: boolean;
  model?: string;
}

/** Payload of the `error` event. */
export interface BriefError {
  code?: string;
  message?: string;
}

/** A parsed clinician-brief stream event, discriminated by `type`. */
export type ClinicianBriefEvent =
  | { type: 'meta'; data: BriefMeta }
  | { type: 'thinking'; data: BriefDelta }
  | { type: 'tool'; data: BriefTool }
  | { type: 'token'; data: BriefDelta }
  | { type: 'done'; data: BriefDone }
  | { type: 'error'; data: BriefError };

/** One raw SSE frame: an event name plus its `data:` lines joined by \n. */
export interface SseMessage {
  event: string;
  data: string;
}

function parseBlock(block: string): SseMessage | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const raw of block.split(/\r?\n/)) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line === '' || line.startsWith(':')) continue; // blank / comment / keep-alive
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

/**
 * Incremental SSE parser. Feed decoded text via `push()`; complete events
 * (terminated by a blank line) are returned. `flush()` emits a trailing
 * event if the stream ended without a final blank line.
 */
export function createSseParser() {
  let buffer = '';
  const boundary = /\r?\n\r?\n/;

  function take(): SseMessage[] {
    const messages: SseMessage[] = [];
    for (let match = boundary.exec(buffer); match; match = boundary.exec(buffer)) {
      const block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const message = parseBlock(block);
      if (message) messages.push(message);
    }
    return messages;
  }

  return {
    push(chunk: string): SseMessage[] {
      buffer += chunk;
      return take();
    },
    flush(): SseMessage[] {
      const block = buffer;
      buffer = '';
      const message = parseBlock(block);
      return message ? [message] : [];
    },
  };
}

export interface ClinicianBriefStreamOptions {
  /** Bearer token for the API (same convention as the `api.*` methods). */
  token?: string | null;
  /** Called with each text delta as `token` events arrive. */
  onToken?: (delta: string) => void;
  /** Called for every parsed stream event (`token` included). */
  onEvent?: (event: ClinicianBriefEvent) => void;
  /** Aborts the underlying fetch — cancel button / component unmount. */
  signal?: AbortSignal;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/** Best-effort `detail` extraction for non-2xx responses (same shape as
 * the JSON API: FastAPI `detail` string, or a status fallback). */
async function errorDetail(response: Response): Promise<string> {
  try {
    const payload: unknown = await response.json();
    if (payload !== null && typeof payload === 'object') {
      const detail = (payload as { detail?: unknown }).detail;
      if (typeof detail === 'string') return detail;
    }
  } catch {
    // fall through to the generic message
  }
  return `Request failed (${response.status})`;
}

/**
 * POST the clinician-brief endpoint and consume its SSE stream.
 *
 * Resolves with the `done` payload, or `null` when the stream ends without
 * one (including after an `error` event — that event is still delivered
 * via `onEvent`). Throws `ApiError` for transport/HTTP failures and the
 * `AbortError` when `signal` fires.
 */
export async function streamClinicianBrief(
  patientId: string,
  options: ClinicianBriefStreamOptions = {},
): Promise<BriefDone | null> {
  const { token, onToken, onEvent, signal } = options;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${V1}/ai/clinician-brief`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({ patient_id: patientId }),
      signal,
    });
  } catch (error) {
    if (isAbort(error)) throw error;
    throw new ApiError(0, `Cannot reach the API at ${API_BASE_URL}`);
  }

  if (!response.ok) {
    throw new ApiError(response.status, await errorDetail(response));
  }
  if (!response.body) {
    throw new ApiError(response.status, 'Brief stream unavailable — empty response body');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const parser = createSseParser();
  let done: BriefDone | null = null;

  /** Dispatch one SSE frame; returns true when the stream is finished. */
  function dispatch(message: SseMessage): boolean {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(message.data);
    } catch {
      parsed = null;
    }
    const data = parsed !== null && typeof parsed === 'object' ? parsed : {};
    onEvent?.({ type: message.event, data } as ClinicianBriefEvent);
    if (message.event === 'token') {
      const delta = (data as BriefDelta).delta;
      if (typeof delta === 'string') onToken?.(delta);
    } else if (message.event === 'done') {
      done = data as BriefDone;
    }
    return message.event === 'done' || message.event === 'error';
  }

  try {
    for (;;) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      if (parser.push(decoder.decode(value, { stream: true })).some(dispatch)) {
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    // A stream that closed without a trailing blank line may still hold
    // one final event in the buffer.
    for (const message of parser.flush()) dispatch(message);
  } finally {
    reader.releaseLock();
  }

  return done;
}
