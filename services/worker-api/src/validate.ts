/** Request validation — hand-rolled stand-in for the Pydantic schemas.
 *
 * Every failure raises a 422 with FastAPI's `{"detail": [{loc, msg, type}]}`
 * envelope so generated clients keep working. Validators throw on the first
 * bad field (FastAPI collects all errors — a single-item list is close
 * enough for this prototype).
 */

import type { Context } from 'hono';
import { fieldError } from './errors';

const UUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function isUuid(v: unknown): v is string {
  return typeof v === 'string' && UUID_RE.test(v);
}

/** Parse the JSON request body; non-object/missing bodies → 422. */
export async function body(c: Context): Promise<Record<string, unknown>> {
  let parsed: unknown;
  try {
    parsed = await c.req.json();
  } catch {
    fieldError('body', 'body', 'Invalid JSON body', 'json_invalid');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    fieldError('body', 'body', 'Input should be a valid object', 'model_attributes_type');
  }
  return parsed as Record<string, unknown>;
}

export function reqStr(
  v: unknown,
  field: string,
  opts: { min?: number; max?: number } = {},
): string {
  if (typeof v !== 'string') {
    fieldError('body', field, 'Field required / input should be a valid string', 'string_type', v);
  }
  const s = v as string;
  if (opts.min != null && s.length < opts.min) {
    fieldError('body', field, `String should have at least ${opts.min} characters`, 'too_short', v);
  }
  if (opts.max != null && s.length > opts.max) {
    fieldError('body', field, `String should have at most ${opts.max} characters`, 'too_long', v);
  }
  return s;
}

export function optStr(v: unknown, field: string, opts: { max?: number } = {}): string | null {
  if (v === undefined || v === null) return null;
  return reqStr(v, field, opts);
}

export function reqUuid(
  v: unknown,
  field: string,
  where: 'body' | 'query' | 'path' = 'body',
): string {
  if (!isUuid(v)) {
    fieldError(where, field, 'Input should be a valid UUID', 'uuid_parsing', v);
  }
  return (v as string).toLowerCase();
}

export function optUuid(
  v: unknown,
  field: string,
  where: 'body' | 'query' | 'path' = 'body',
): string | null {
  if (v === undefined || v === null) return null;
  return reqUuid(v, field, where);
}

/** UUID path parameter (FastAPI Path(uuid.UUID) → 422 on garbage). */
export function pathUuid(c: Context, name: string): string {
  return reqUuid(c.req.param(name), name, 'path');
}

/** Optional UUID query parameter. */
export function queryUuid(c: Context, name: string): string | null {
  const raw = c.req.query(name);
  if (raw === undefined || raw === null || raw === '') return null;
  return reqUuid(raw, name, 'query');
}

export function queryStr(c: Context, name: string): string | null {
  const raw = c.req.query(name);
  return raw === undefined || raw === '' ? null : raw;
}

export function reqEnum<T extends string>(v: unknown, field: string, allowed: readonly T[]): T {
  if (typeof v !== 'string' || !allowed.includes(v as T)) {
    fieldError(
      'body',
      field,
      `Input should be ${allowed.map((a) => `'${a}'`).join(', ')}`,
      'enum',
      v,
    );
  }
  return v as T;
}

export function optEnum<T extends string>(
  v: unknown,
  field: string,
  allowed: readonly T[],
  fallback: T,
): T {
  if (v === undefined || v === null) return fallback;
  return reqEnum(v, field, allowed);
}

export function reqInt(v: unknown, field: string, opts: { ge?: number; le?: number } = {}): number {
  if (typeof v !== 'number' || !Number.isInteger(v)) {
    fieldError('body', field, 'Input should be a valid integer', 'int_type', v);
  }
  const n = v as number;
  if (opts.ge != null && n < opts.ge) {
    fieldError(
      'body',
      field,
      `Input should be greater than or equal to ${opts.ge}`,
      'greater_than_equal',
      v,
    );
  }
  if (opts.le != null && n > opts.le) {
    fieldError(
      'body',
      field,
      `Input should be less than or equal to ${opts.le}`,
      'less_than_equal',
      v,
    );
  }
  return n;
}

export function reqNum(v: unknown, field: string, opts: { ge?: number; le?: number } = {}): number {
  if (typeof v !== 'number' || Number.isNaN(v)) {
    fieldError('body', field, 'Input should be a valid number', 'float_type', v);
  }
  const n = v as number;
  if (opts.ge != null && n < opts.ge) {
    fieldError(
      'body',
      field,
      `Input should be greater than or equal to ${opts.ge}`,
      'greater_than_equal',
      v,
    );
  }
  if (opts.le != null && n > opts.le) {
    fieldError(
      'body',
      field,
      `Input should be less than or equal to ${opts.le}`,
      'less_than_equal',
      v,
    );
  }
  return n;
}

export function reqBool(v: unknown, field: string): boolean {
  if (typeof v !== 'boolean') {
    fieldError('body', field, 'Input should be a valid boolean', 'bool_type', v);
  }
  return v as boolean;
}

export function optObj(v: unknown, field: string): Record<string, unknown> {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) {
    fieldError('body', field, 'Input should be a valid dictionary', 'dict_type', v);
  }
  return v as Record<string, unknown>;
}

export function optList(v: unknown, field: string): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) {
    fieldError('body', field, 'Input should be a valid list', 'list_type', v);
  }
  return v as unknown[];
}

/** 'YYYY-MM-DD' date string. */
export function reqDate(v: unknown, field: string, where: 'body' | 'query' = 'body'): string {
  if (typeof v !== 'string' || !DATE_RE.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) {
    fieldError(where, field, 'Input should be a valid date', 'date_from_datetime_parsing', v);
  }
  return v as string;
}

/** Datetime → normalized ISO-8601 UTC string for storage/comparison. */
export function reqDatetime(v: unknown, field: string, where: 'body' | 'query' = 'body'): string {
  if (typeof v !== 'string') {
    fieldError(where, field, 'Input should be a valid datetime', 'datetime_type', v);
  }
  const d = new Date(v as string);
  if (Number.isNaN(d.getTime())) {
    fieldError(where, field, 'Input should be a valid datetime', 'datetime_from_date_parsing', v);
  }
  return d.toISOString();
}

/** Optional datetime query param ('from' / 'to'), normalized for SQL compare. */
export function queryDatetime(c: Context, name: string): string | null {
  const raw = c.req.query(name);
  if (raw === undefined || raw === '') return null;
  return reqDatetime(raw, name, 'query');
}

/** Required date query param ('from' / 'to' on /analytics/adherence). */
export function queryDate(c: Context, name: string): string {
  const raw = c.req.query(name);
  if (raw === undefined || raw === '') {
    fieldError('query', name, 'Field required', 'missing');
  }
  return reqDate(raw, name, 'query');
}

/** Optional boolean query param ('completed', 'unacknowledged_only'). */
export function queryBool(c: Context, name: string): boolean | null {
  const raw = c.req.query(name);
  if (raw === undefined || raw === '') return null;
  const low = raw.toLowerCase();
  if (low === 'true' || low === '1' || low === 'yes') return true;
  if (low === 'false' || low === '0' || low === 'no') return false;
  fieldError('query', name, 'Input should be a valid boolean', 'bool_parsing', raw);
}

/** Enum query param (e.g. pain `timing`). */
export function queryEnum<T extends string>(
  c: Context,
  name: string,
  allowed: readonly T[],
): T | null {
  const raw = c.req.query(name);
  if (raw === undefined || raw === '') return null;
  if (!allowed.includes(raw as T)) {
    fieldError(
      'query',
      name,
      `Input should be ${allowed.map((a) => `'${a}'`).join(', ')}`,
      'enum',
      raw,
    );
  }
  return raw as T;
}
