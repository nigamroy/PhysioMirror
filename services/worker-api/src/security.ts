/** Password hashing + JWT helpers — port of app/security.py.
 *
 * DEVIATION: the FastAPI backend hashes passwords with argon2 (pwdlib).
 * argon2 cannot run on Cloudflare Workers, so this port uses
 * PBKDF2-HMAC-SHA256 via WebCrypto with 100k iterations and a 16-byte salt.
 * Hash format: `pbkdf2$<iterations>$<salt_b64>$<hash_b64>`.
 * Argon2 hashes from the Python backend are NOT verifiable here — seed and
 * migrated data must be re-hashed (the seed does this automatically).
 */

import { SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { ACCESS_TOKEN_EXPIRE_MINUTES, REFRESH_TOKEN_EXPIRE_DAYS, type Env, jwtSecret } from './env';

const PBKDF2_ITERATIONS = 100_000;
const enc = new TextEncoder();

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function pbkdf2(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations },
    key,
    256,
  );
  return new Uint8Array(bits);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2$${PBKDF2_ITERATIONS}$${toB64(salt)}$${toB64(hash)}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false;
  const iterations = Number.parseInt(parts[1] ?? '', 10);
  if (!Number.isFinite(iterations) || iterations <= 0) return false;
  const salt = fromB64(parts[2] ?? '');
  const expected = fromB64(parts[3] ?? '');
  const actual = await pbkdf2(password, salt, iterations);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= (actual[i] ?? 0) ^ (expected[i] ?? 0);
  return diff === 0;
}

// ---------------------------------------------------------------------------
// JWT (HS256 via jose / WebCrypto)
// ---------------------------------------------------------------------------

function key(env: Env): Uint8Array {
  return enc.encode(jwtSecret(env));
}

export async function createAccessToken(env: Env, userId: string, role: string): Promise<string> {
  return new SignJWT({ role, type: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setJti(crypto.randomUUID())
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_EXPIRE_MINUTES}m`)
    .sign(key(env));
}

/** Mint a refresh token whose `jti` equals the refresh_tokens row id. */
export async function createRefreshToken(
  env: Env,
  userId: string,
  tokenId: string,
): Promise<string> {
  return new SignJWT({ type: 'refresh' })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setJti(tokenId)
    .setIssuedAt()
    .setExpirationTime(`${REFRESH_TOKEN_EXPIRE_DAYS}d`)
    .sign(key(env));
}

/** Verify + decode a JWT; throws (jose errors) on any failure. */
export async function decodeToken(env: Env, token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, key(env), { algorithms: ['HS256'] });
  return payload;
}
