/**
 * Routing Worker for the PhysioMirror FastAPI container (decision D1).
 *
 * Cloudflare Containers pattern (https://developers.cloudflare.com/containers/):
 * the `ApiContainer` Durable Object owns a container instance running the
 * FastAPI image; `getRandom` spreads requests across up to MAX_INSTANCES
 * named instances. Every request is forwarded to the container's HTTP port.
 *
 * Runtime env wiring: Worker `vars` (wrangler.jsonc) and secrets
 * (`wrangler secret put`) are readable via `env` and forwarded into the
 * container process as env vars through `envVars` — see
 * https://developers.cloudflare.com/containers/examples/env-vars-and-secrets/.
 * The FastAPI `Settings` class then reads them like any other env var.
 */

import { Container, getRandom } from '@cloudflare/containers';
import { env } from 'cloudflare:workers';

// The DO binding + vars come from wrangler.jsonc; the three *_SECRET-style
// vars below are Worker Secrets set with `wrangler secret put`
// (docs/DEPLOY_FASTAPI.md) — they never appear in the config file.
declare global {
  namespace Cloudflare {
    interface Env {
      API_CONTAINER: DurableObjectNamespace<ApiContainer>;
      AI: Ai;
      // vars
      APP_ENV: string;
      CORS_ORIGINS: string;
      CF_ACCOUNT_ID: string;
      CF_AI_BASE_URL: string;
      SAFETY_VIOLATION_THRESHOLD: string;
      INACTIVITY_ALERT_DAYS: string;
      // secrets — all three are required for the container to serve traffic
      DATABASE_URL: string;
      JWT_SECRET_KEY: string;
      CF_AI_API_TOKEN: string;
    }
  }
}

// Keep in sync with `containers[].max_instances` in wrangler.jsonc.
const MAX_INSTANCES = 3;

export class ApiContainer extends Container {
  // uvicorn binds 0.0.0.0:8000 inside the container (docker-entrypoint.sh).
  defaultPort = 8000;
  // Stop the instance after 10 min without requests; inflight requests
  // (including SSE streams) keep it awake.
  sleepAfter = '10m';
  envVars = {
    APP_ENV: env.APP_ENV,
    CORS_ORIGINS: env.CORS_ORIGINS,
    CF_ACCOUNT_ID: env.CF_ACCOUNT_ID,
    CF_AI_BASE_URL: env.CF_AI_BASE_URL,
    SAFETY_VIOLATION_THRESHOLD: env.SAFETY_VIOLATION_THRESHOLD,
    INACTIVITY_ALERT_DAYS: env.INACTIVITY_ALERT_DAYS,
    DATABASE_URL: env.DATABASE_URL,
    JWT_SECRET_KEY: env.JWT_SECRET_KEY,
    CF_AI_API_TOKEN: env.CF_AI_API_TOKEN,
  };
}

/**
 * Internal Workers AI proxy — containers can't hold an `AI` binding, so
 * the container calls this Worker's own URL with the same path shape as
 * the public REST API (`{CF_AI_BASE_URL}/accounts/{acct}/ai/run/{model}`)
 * and we run it on the binding. Authenticated by the CF_AI_API_TOKEN
 * shared secret, which is also forwarded to the container as its bearer.
 */
const INTERNAL_AI_PREFIX = '/internal/cf/accounts/';
const AI_RUN_MARKER = '/ai/run/';

async function handleInternalAi(request: Request): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response('Method not allowed', { status: 405 });
  }
  const secret = env.CF_AI_API_TOKEN;
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return new Response('Unauthorized', { status: 401 });
  }
  const { pathname } = new URL(request.url);
  const marker = pathname.indexOf(AI_RUN_MARKER);
  if (!pathname.startsWith(INTERNAL_AI_PREFIX) || marker === -1) {
    return new Response('Not found', { status: 404 });
  }
  const model = pathname.slice(marker + AI_RUN_MARKER.length);
  const inputs = (await request.json()) as Record<string, unknown>;
  const out = (await env.AI.run(model as keyof AiModels, inputs)) as unknown;
  // Streaming calls return a ReadableStream (SSE) or Response — pass through.
  if (out instanceof ReadableStream) {
    return new Response(out, {
      headers: { 'content-type': 'text/event-stream' },
    });
  }
  if (out instanceof Response) {
    return out;
  }
  // Mirror the REST envelope the FastAPI client unwraps.
  return Response.json({ result: out, success: true, errors: [], messages: [] });
}

export default {
  async fetch(request: Request): Promise<Response> {
    if (new URL(request.url).pathname.startsWith(INTERNAL_AI_PREFIX)) {
      return handleInternalAi(request);
    }
    const container = await getRandom(env.API_CONTAINER, MAX_INSTANCES);
    return container.fetch(request);
  },
  // Daily cron (triggers.crons in wrangler.jsonc): wake one container and run
  // the maintenance sweep — inactivity alerts + expired-recording purge —
  // through the secret-gated /internal/maintenance route.
  async scheduled(): Promise<void> {
    const container = await getRandom(env.API_CONTAINER, MAX_INSTANCES);
    await container.fetch(
      new Request('http://container/api/v1/internal/maintenance', {
        method: 'POST',
        headers: { authorization: `Bearer ${env.CF_AI_API_TOKEN}` },
      }),
    );
  },
};
