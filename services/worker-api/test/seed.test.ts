/** Seed endpoint + health checks. */

import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';
import { api, useFreshDb } from './helpers';

useFreshDb();

describe('health', () => {
  it('unversioned and versioned health endpoints', async () => {
    for (const path of ['/health', '/api/v1/health']) {
      const resp = await SELF.fetch(`http://localhost${path}`);
      expect(resp.status).toBe(200);
      expect(((await resp.json()) as { status: string }).status).toBe('ok');
    }
  });

  it('CORS preflight is permissive', async () => {
    const resp = await SELF.fetch('http://localhost/api/v1/auth/login', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    });
    expect(resp.headers.get('access-control-allow-origin')).toBe('*');
  });
});

describe('admin seed', () => {
  it('seeds demo users who can log in (PBKDF2 hashes)', async () => {
    const seeded = await SELF.fetch('http://localhost/api/v1/admin/seed', {
      method: 'POST',
      headers: { 'X-Seed-Token': 'test-seed-token' },
    });
    expect(seeded.status).toBe(200);

    const login = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'patient1@rehabcoach.dev', password: 'Password123!' },
    });
    expect(login.status).toBe(200);
    const { access_token } = (await login.json()) as { access_token: string };

    const plans = await api('/api/v1/plans/active', { token: access_token });
    expect(plans.status).toBe(200);
    const plan = (await plans.json()) as { status: string; items: unknown[] };
    expect(plan.status).toBe('active');
    expect(plan.items.length).toBe(3);

    // Idempotent — running again is a no-op.
    const again = await SELF.fetch('http://localhost/api/v1/admin/seed', {
      method: 'POST',
      headers: { 'X-Seed-Token': 'test-seed-token' },
    });
    expect(again.status).toBe(200);
  });

  it('wrong seed token → 403', async () => {
    const resp = await SELF.fetch('http://localhost/api/v1/admin/seed', {
      method: 'POST',
      headers: { 'X-Seed-Token': 'wrong' },
    });
    expect(resp.status).toBe(403);
  });
});
