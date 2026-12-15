/**
 * Typed client for the AI features on the worker API
 * (`/api/v1/ai/*` — weekly insights, motivational messages).
 *
 * Mirrors the pattern in `src/lib/client.ts` — same base URL, same Bearer
 * token — but stays a separate module because the endpoints live on the
 * Cloudflare worker, not the FastAPI service the generated types describe.
 *
 * Streaming endpoints (chat, session-summary, clinician-brief) live in
 * `src/ai/stream.ts` — they reuse the URL/header/error helpers exported
 * here so both transports share one auth + error contract.
 *
 * Resilience contract: every call has a ~15 s timeout and throws a
 * normalized {@link AiError}. Callers treat `status === 503` (and any
 * network/404 failure) as "feature unavailable → render nothing".
 */
import { API_BASE_URL } from '../lib/api';
import { loadTokens } from '../lib/storage';

/** Worker base — override per-environment with EXPO_PUBLIC_AI_API_URL. */
const AI_BASE_URL = process.env.EXPO_PUBLIC_AI_API_URL ?? API_BASE_URL;

/** Hard ceiling for any AI request (spec: ~15 s). */
export const AI_TIMEOUT_MS = 15_000;

/** Locales the insights/motivation endpoints understand. */
export type AiLocale = 'en' | 'hi' | 'mr';

export interface AiInsight {
  title: string;
  body: string;
}

export interface AiInsightsOut {
  insights: AiInsight[];
  generated_at: string;
  model: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiMotivationOut {
  message: string;
  model: string;
}

/** Normalized AI error — `status === 0` means network failure/timeout. */
export class AiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AiError';
    this.status = status;
  }
}

// --- shared helpers (also used by the SSE transport in ./stream.ts) --------

/** Absolute URL for a worker path (`/api/v1/ai/...`). */
export function aiUrl(path: string): string {
  return `${AI_BASE_URL}${path}`;
}

/**
 * Headers for an AI request: `Accept` negotiates the transport
 * (`application/json` for the JSON endpoints, `text/event-stream` for SSE),
 * `Content-Type` is added when the request carries a JSON body, and the
 * stored Bearer token is attached when the user is signed in.
 */
export async function aiHeaders(accept: string, hasBody: boolean): Promise<Record<string, string>> {
  const tokens = await loadTokens().catch(() => null);

  const headers: Record<string, string> = { Accept: accept };
  if (hasBody) headers['Content-Type'] = 'application/json';
  if (tokens?.accessToken) headers.Authorization = `Bearer ${tokens.accessToken}`;
  return headers;
}

/**
 * Reads a non-2xx AI response into a normalized {@link AiError}. Works with
 * both the standard `Response` shape and expo's `FetchResponse` (same API).
 */
export async function readAiError(response: {
  status: number;
  json: () => Promise<unknown>;
}): Promise<AiError> {
  let message = `AI request failed (${response.status})`;
  try {
    const payload: unknown = await response.json();
    if (typeof payload === 'object' && payload !== null) {
      // Worker error envelope: {error:{code:'ai_unavailable'|...}}
      const error = (payload as { error?: { code?: unknown; message?: unknown } }).error;
      if (typeof error?.message === 'string' && error.message) {
        message = error.message;
      } else if (typeof error?.code === 'string' && error.code) {
        message = error.code;
      }
    }
  } catch {
    // Non-JSON error body — keep the generic message.
  }
  return new AiError(response.status, message);
}

/** Wrap a fetch rejection in an AiError (abort → "timed out" wording). */
export function normalizeFetchError(cause: unknown): AiError {
  return new AiError(
    0,
    cause instanceof Error && cause.name === 'AbortError'
      ? 'AI request timed out'
      : cause instanceof Error
        ? cause.message
        : 'Network request failed',
  );
}

interface RequestOptions {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
}

async function request<T>({ method, path, body }: RequestOptions): Promise<T> {
  const headers = await aiHeaders('application/json', body !== undefined);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(aiUrl(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch (cause) {
    throw normalizeFetchError(cause);
  } finally {
    clearTimeout(timer);
  }

  if (!response.ok) {
    throw await readAiError(response);
  }

  return (await response.json()) as T;
}

/** Normalize any UI/device language to a locale the AI endpoints support. */
export function toAiLocale(language: string | null | undefined): AiLocale {
  return language === 'hi' || language === 'mr' ? language : 'en';
}

/** GET /ai/insights — weekly AI insights in the caller's locale. */
export function getInsights(locale: AiLocale): Promise<AiInsightsOut> {
  return request<AiInsightsOut>({
    method: 'GET',
    path: `/api/v1/ai/insights?locale=${locale}`,
  });
}

/** POST /ai/motivation — one localized motivational line. */
export function getMotivation(locale: AiLocale): Promise<AiMotivationOut> {
  return request<AiMotivationOut>({
    method: 'POST',
    path: '/api/v1/ai/motivation',
    body: { locale },
  });
}
