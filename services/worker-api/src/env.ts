/** Worker bindings + tunables. Mirrors app/config.py. */

/** Structural subset of the Workers AI binding used by src/ai.ts.
 *
 * Deliberately narrower than `@cloudflare/workers-types`' `Ai` class — the
 * real binding is structurally compatible, and test stubs only need `run`. */
export interface AiLike {
  run(model: string, payload: Record<string, unknown>, options?: unknown): Promise<unknown>;
}

export interface Env {
  /** D1 database binding (wrangler.jsonc `d1_databases`). */
  DB: D1Database;
  /** Workers AI binding (wrangler.jsonc `ai`). Absent in tests without a stub. */
  AI?: AiLike;
  /** HMAC-SHA256 JWT signing key — secret (`.dev.vars` / `wrangler secret`). */
  JWT_SECRET?: string;
  /** When set, POST /api/v1/admin/seed is enabled and requires this token. */
  SEED_TOKEN?: string;
  /** Server-side alert-rule thresholds (vars, not secrets). */
  SAFETY_VIOLATION_THRESHOLD?: string;
  INACTIVITY_ALERT_DAYS?: string;
}

/** Insecure default so the worker boots in dev/tests without secrets. */
export function jwtSecret(env: Env): string {
  return env.JWT_SECRET ?? 'dev-insecure-jwt-secret';
}

export function safetyViolationThreshold(env: Env): number {
  const n = Number.parseInt(env.SAFETY_VIOLATION_THRESHOLD ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 3;
}

export function inactivityAlertDays(env: Env): number {
  const n = Number.parseInt(env.INACTIVITY_ALERT_DAYS ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : 2;
}

/** Access/refresh lifetimes — same as the FastAPI settings. */
export const ACCESS_TOKEN_EXPIRE_MINUTES = 30;
export const REFRESH_TOKEN_EXPIRE_DAYS = 7;
