/** Auth endpoints — port of app/api/routes/auth.py.
 * register / login / refresh (rotating) / logout / me.
 */

import { Hono } from 'hono';
import { httpError, fieldError } from '../errors';
import type { Env } from '../env';
import { authMiddleware, user } from '../auth';
import {
  clinicianProfileOut,
  nowIso,
  one,
  patientProfileOut,
  userOut,
  uuid,
  type ClinicianProfileRow,
  type PatientProfileRow,
  type RefreshTokenRow,
  type UserRow,
} from '../db';
import {
  createAccessToken,
  createRefreshToken,
  decodeToken,
  hashPassword,
  verifyPassword,
} from '../security';
import { body, optEnum, optStr, reqEnum, reqStr } from '../validate';
import { REFRESH_TOKEN_EXPIRE_DAYS } from '../env';

const LANGUAGES = ['en', 'hi', 'mr'] as const;
const REGISTER_ROLES = ['patient', 'caregiver'] as const;

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

async function issueTokenPair(env: Env, u: UserRow) {
  const tokenId = uuid();
  const expiresAt = new Date(
    Date.now() + REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();
  await env.DB.prepare(
    'INSERT INTO refresh_tokens (id, user_id, expires_at, revoked_at, created_at) VALUES (?, ?, ?, NULL, ?)',
  )
    .bind(tokenId, u.id, expiresAt, nowIso())
    .run();
  return {
    access_token: await createAccessToken(env, u.id, u.role),
    refresh_token: await createRefreshToken(env, u.id, tokenId),
    token_type: 'bearer',
  };
}

const app = new Hono<AppEnv>();

app.post('/register', async (c) => {
  const b = await body(c);
  const emailRaw = reqStr(b.email, 'email', { min: 3, max: 320 });
  if (!emailRaw.includes('@') || emailRaw.startsWith('@') || emailRaw.endsWith('@')) {
    fieldError('body', 'email', 'invalid email address', 'value_error', b.email);
  }
  const email = emailRaw.toLowerCase();
  const password = reqStr(b.password, 'password', { min: 8, max: 128 });
  const phone = optStr(b.phone, 'phone', { max: 32 });
  const role = optEnum(b.role, 'role', REGISTER_ROLES, 'patient');
  const preferredLanguage = optEnum(b.preferred_language, 'preferred_language', LANGUAGES, 'en');

  const existing = await one<{ id: string }>(
    c.env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email),
  );
  if (existing !== null) httpError(409, 'Email already registered');

  const now = nowIso();
  const id = uuid();
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, phone, password_hash, role, preferred_language, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, email, phone, await hashPassword(password), role, preferredLanguage, now, now)
    .run();

  if (role === 'patient') {
    await c.env.DB.prepare(
      `INSERT INTO patient_profiles (id, user_id, surgery_type, surgery_date, notes, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, NULL, ?, ?)`,
    )
      .bind(uuid(), id, now, now)
      .run();
  }

  const u = (await one<UserRow>(c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id)))!;
  return c.json(await issueTokenPair(c.env, u), 201);
});

app.post('/login', async (c) => {
  const b = await body(c);
  const email = reqStr(b.email, 'email').toLowerCase();
  const password = reqStr(b.password, 'password');

  const u = await one<UserRow>(c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email));
  if (u === null || !(await verifyPassword(password, u.password_hash))) {
    httpError(401, 'Invalid credentials');
  }
  return c.json(await issueTokenPair(c.env, u!));
});

app.post('/refresh', async (c) => {
  const b = await body(c);
  const token = reqStr(b.refresh_token, 'refresh_token');

  let tokenId: string;
  let userId: string;
  try {
    const payload = await decodeToken(c.env, token);
    if (payload.type !== 'refresh') throw new Error('wrong token type');
    tokenId = String(payload.jti);
    userId = String(payload.sub);
  } catch {
    httpError(401, 'Invalid refresh token');
  }

  const row = await one<RefreshTokenRow>(
    c.env.DB.prepare('SELECT * FROM refresh_tokens WHERE id = ?').bind(tokenId!),
  );
  if (row === null || row.user_id !== userId!) {
    httpError(401, 'Invalid refresh token');
  }
  if (row!.revoked_at !== null || row!.expires_at <= nowIso()) {
    httpError(401, 'Refresh token revoked or expired');
  }

  const u = await one<UserRow>(c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId!));
  if (u === null) httpError(401, 'User no longer exists');

  // Rotate: old token is dead from here on.
  await c.env.DB.prepare('UPDATE refresh_tokens SET revoked_at = ? WHERE id = ?')
    .bind(nowIso(), row!.id)
    .run();
  return c.json(await issueTokenPair(c.env, u));
});

app.post('/logout', async (c) => {
  // Idempotent — never fails (mirrors the Python impl), but the body shape
  // is still validated (missing refresh_token → 422 like FastAPI).
  const b = await body(c);
  const token = reqStr(b.refresh_token, 'refresh_token');
  try {
    const payload = await decodeToken(c.env, token);
    if (payload.type === 'refresh' && typeof payload.jti === 'string') {
      await c.env.DB.prepare(
        'UPDATE refresh_tokens SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL',
      )
        .bind(nowIso(), payload.jti)
        .run();
    }
  } catch {
    // swallow — logout always succeeds
  }
  return c.body(null, 204);
});

app.get('/me', authMiddleware, async (c) => {
  const u = user(c);
  let patientProfile = null;
  let clinicianProfile = null;
  if (u.role === 'patient') {
    const row = await one<PatientProfileRow>(
      c.env.DB.prepare('SELECT * FROM patient_profiles WHERE user_id = ?').bind(u.id),
    );
    patientProfile = row ? patientProfileOut(row) : null;
  } else if (u.role === 'clinician') {
    const row = await one<ClinicianProfileRow>(
      c.env.DB.prepare('SELECT * FROM clinician_profiles WHERE user_id = ?').bind(u.id),
    );
    clinicianProfile = row ? clinicianProfileOut(row) : null;
  }
  return c.json({
    user: userOut(u),
    patient_profile: patientProfile,
    clinician_profile: clinicianProfile,
  });
});

export default app;
