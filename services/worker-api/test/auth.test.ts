/** Auth flow tests — mirrors tests/test_auth.py. */

import { describe, expect, it } from 'vitest';
import { api, login, PASSWORD, seedWorld, useFreshDb } from './helpers';

useFreshDb();

describe('auth', () => {
  it('register patient returns tokens and a patient_profile', async () => {
    const resp = await api('/api/v1/auth/register', {
      method: 'POST',
      body: {
        email: 'new@patient.dev',
        password: 'Secret123!',
        role: 'patient',
        preferred_language: 'hi',
      },
    });
    expect(resp.status).toBe(201);
    const body = (await resp.json()) as { access_token: string; refresh_token: string };
    expect(body.access_token).toBeTruthy();
    expect(body.refresh_token).toBeTruthy();

    const me = await api('/api/v1/auth/me', { token: body.access_token });
    expect(me.status).toBe(200);
    const meBody = (await me.json()) as {
      user: { role: string };
      patient_profile: unknown;
    };
    expect(meBody.user.role).toBe('patient');
    expect(meBody.patient_profile).not.toBeNull();
  });

  it('register caregiver succeeds', async () => {
    const resp = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { email: 'cg@x.dev', password: 'Secret123!', role: 'caregiver' },
    });
    expect(resp.status).toBe(201);
  });

  it('register clinician/admin is rejected with 422', async () => {
    for (const role of ['clinician', 'admin']) {
      const resp = await api('/api/v1/auth/register', {
        method: 'POST',
        body: { email: `${role}@x.dev`, password: 'Secret123!', role },
      });
      expect(resp.status).toBe(422);
      const body = (await resp.json()) as { detail: unknown };
      expect(Array.isArray(body.detail)).toBe(true);
    }
  });

  it('register duplicate email → 409', async () => {
    await seedWorld();
    const resp = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { email: 'patient1@test.dev', password: 'Secret123!' },
    });
    expect(resp.status).toBe(409);
    expect(((await resp.json()) as { detail: string }).detail).toBe('Email already registered');
  });

  it('login and /me', async () => {
    await seedWorld();
    const token = await login('patient1@test.dev');
    const me = await api('/api/v1/auth/me', { token });
    expect(me.status).toBe(200);
    expect(((await me.json()) as { user: { email: string } }).user.email).toBe('patient1@test.dev');
  });

  it('login wrong password → 401', async () => {
    await seedWorld();
    const resp = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'patient1@test.dev', password: 'wrong' },
    });
    expect(resp.status).toBe(401);
  });

  it('refresh rotates and replaying the old token fails', async () => {
    await seedWorld();
    const loginResp = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'patient1@test.dev', password: PASSWORD },
    });
    const { refresh_token } = (await loginResp.json()) as { refresh_token: string };

    const resp = await api('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refresh_token },
    });
    expect(resp.status).toBe(200);
    const pair = (await resp.json()) as { refresh_token: string; access_token: string };
    expect(pair.refresh_token).not.toBe(refresh_token);

    const replay = await api('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refresh_token },
    });
    expect(replay.status).toBe(401);

    const me = await api('/api/v1/auth/me', { token: pair.access_token });
    expect(me.status).toBe(200);
  });

  it('logout revokes the refresh token', async () => {
    await seedWorld();
    const loginResp = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'patient1@test.dev', password: PASSWORD },
    });
    const { refresh_token } = (await loginResp.json()) as { refresh_token: string };
    const out = await api('/api/v1/auth/logout', {
      method: 'POST',
      body: { refresh_token },
    });
    expect(out.status).toBe(204);
    const resp = await api('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refresh_token },
    });
    expect(resp.status).toBe(401);
  });

  it('unauthenticated requests → 401', async () => {
    for (const path of [
      '/api/v1/auth/me',
      '/api/v1/patients',
      '/api/v1/sessions',
      '/api/v1/alerts',
      '/api/v1/exercise-templates',
      '/api/v1/consents',
    ]) {
      const resp = await api(path);
      expect(resp.status, path).toBe(401);
    }
  });

  it('access token cannot be used as a refresh token', async () => {
    await seedWorld();
    const loginResp = await api('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'patient1@test.dev', password: PASSWORD },
    });
    const { access_token } = (await loginResp.json()) as { access_token: string };
    const resp = await api('/api/v1/auth/refresh', {
      method: 'POST',
      body: { refresh_token: access_token },
    });
    expect(resp.status).toBe(401);
  });
});
