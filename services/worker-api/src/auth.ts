/** Authentication + RBAC — port of app/deps.py.
 *
 * Authorization model: `care_links` is THE basis — a clinician or caregiver
 * may only act on patients they are linked to. Patients act on their own
 * data only. Admins bypass link checks. Caregivers are read-only.
 */

import type { Context, Next } from 'hono';
import { httpError } from './errors';
import { one, type UserRow } from './db';
import { decodeToken } from './security';
import type { Env } from './env';

export const ROLES = ['patient', 'clinician', 'caregiver', 'admin'] as const;
export type Role = (typeof ROLES)[number];

/** Resolve the Bearer access token to a users row, else 401 (deps.py:get_current_user). */
export async function getCurrentUser(
  c: Context<{ Bindings: Env; Variables: { user: UserRow } }>,
): Promise<UserRow> {
  const header = c.req.header('Authorization');
  if (!header || !header.toLowerCase().startsWith('bearer ')) {
    httpError(401, 'Not authenticated');
  }
  const token = header.slice(7).trim();
  let userId: string;
  try {
    const payload = await decodeToken(c.env, token);
    if (payload.type !== 'access') throw new Error('wrong token type');
    userId = String(payload.sub);
  } catch {
    httpError(401, 'Invalid token');
  }
  const user = await one<UserRow>(
    c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId!),
  );
  if (user === null) httpError(401, 'User no longer exists');
  return user;
}

/** Hono middleware: authenticate and stash the user on `c.get('user')`. */
export async function authMiddleware(
  c: Context<{ Bindings: Env; Variables: { user: UserRow } }>,
  next: Next,
): Promise<void> {
  c.set('user', await getCurrentUser(c));
  await next();
}

export function user(c: Context): UserRow {
  return c.get('user') as UserRow;
}

/** True when `userId` has a care link to `patientId`. */
export async function isLinked(
  db: D1Database,
  patientId: string,
  userId: string,
): Promise<boolean> {
  const row = await one<{ id: string }>(
    db
      .prepare('SELECT id FROM care_links WHERE patient_id = ? AND linked_user_id = ?')
      .bind(patientId, userId),
  );
  return row !== null;
}

/** Raise 403 unless `u` may touch `patientId`'s data (deps.py:assert_patient_access). */
export async function assertPatientAccess(
  db: D1Database,
  u: UserRow,
  patientId: string,
): Promise<void> {
  if (u.role === 'admin') return;
  if (u.role === 'patient') {
    if (u.id === patientId) return;
    httpError(403, 'Cannot access other patients');
  }
  if (await isLinked(db, patientId, u.id)) return;
  httpError(403, 'Not linked to this patient');
}

/** Dependency factory: require the caller to hold one of `roles` (deps.py:require_role). */
export function requireRole(u: UserRow, ...roles: Role[]): void {
  if (!roles.includes(u.role as Role)) {
    httpError(403, `Requires role: ${roles.join(', ')}`);
  }
}
