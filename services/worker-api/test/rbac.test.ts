/** RBAC matrix for /patients and /care-links — mirrors test_patients_rbac.py. */

import { describe, expect, it } from 'vitest';
import { api, login, myId, seedWorld, useFreshDb } from './helpers';

useFreshDb();

describe('patients RBAC', () => {
  it('clinician sees only linked patients', async () => {
    await seedWorld();
    const token = await login('clinician@test.dev');
    const resp = await api('/api/v1/patients', { token });
    expect(resp.status).toBe(200);
    const emails = ((await resp.json()) as { email: string }[]).map((p) => p.email);
    expect(new Set(emails)).toEqual(new Set(['patient1@test.dev', 'patient2@test.dev']));
  });

  it('caregiver sees only their linked patient', async () => {
    await seedWorld();
    const token = await login('caregiver@test.dev');
    const resp = await api('/api/v1/patients', { token });
    const emails = ((await resp.json()) as { email: string }[]).map((p) => p.email);
    expect(emails).toEqual(['patient1@test.dev']);
  });

  it('admin sees all patients', async () => {
    await seedWorld();
    const token = await login('admin@test.dev');
    const resp = await api('/api/v1/patients', { token });
    expect(((await resp.json()) as unknown[]).length).toBe(3);
  });

  it('patient cannot list patients', async () => {
    await seedWorld();
    const token = await login('patient1@test.dev');
    const resp = await api('/api/v1/patients', { token });
    expect(resp.status).toBe(403);
  });

  it('get patient: self/linked allowed, unlinked denied', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    const c2 = await login('clinician2@test.dev');
    const cg = await login('caregiver@test.dev');
    const p2 = await login('patient2@test.dev');

    expect((await api(`/api/v1/patients/${w.patient1}`, { token: p1 })).status).toBe(200);
    expect((await api(`/api/v1/patients/${w.patient1}`, { token: c1 })).status).toBe(200);
    expect((await api(`/api/v1/patients/${w.patient1}`, { token: cg })).status).toBe(200);
    expect((await api(`/api/v1/patients/${w.patient1}`, { token: c2 })).status).toBe(403);
    expect((await api(`/api/v1/patients/${w.patient1}`, { token: p2 })).status).toBe(403);
  });

  it('patch profile: patient and linked clinician ok; caregiver and unlinked denied', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const c1 = await login('clinician@test.dev');
    const cg = await login('caregiver@test.dev');
    const c2 = await login('clinician2@test.dev');
    const body = { surgery_type: 'TKA', surgery_date: '2026-01-01', notes: 'n' };

    expect(
      (
        await api(`/api/v1/patients/${w.patient1}/profile`, {
          method: 'PATCH',
          token: p1,
          body,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api(`/api/v1/patients/${w.patient1}/profile`, {
          method: 'PATCH',
          token: c1,
          body,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await api(`/api/v1/patients/${w.patient1}/profile`, {
          method: 'PATCH',
          token: cg,
          body,
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await api(`/api/v1/patients/${w.patient1}/profile`, {
          method: 'PATCH',
          token: c2,
          body,
        })
      ).status,
    ).toBe(403);
  });
});

describe('care-links RBAC', () => {
  it('caregiver cannot create links; patient can; duplicate → 409; delete rules', async () => {
    const w = await seedWorld();
    const p2 = await login('patient2@test.dev');
    const cg = await login('caregiver@test.dev');
    const c2 = await login('clinician2@test.dev');

    const linkBody = {
      patient_id: w.patient2,
      linked_user_email: 'caregiver@test.dev',
      relationship: 'daughter',
      role: 'caregiver',
    };

    expect(
      (await api('/api/v1/care-links', { method: 'POST', token: cg, body: linkBody })).status,
    ).toBe(403);

    const created = await api('/api/v1/care-links', {
      method: 'POST',
      token: p2,
      body: linkBody,
    });
    expect(created.status).toBe(201);
    const linkId = ((await created.json()) as { id: string }).id;

    expect(
      (await api('/api/v1/care-links', { method: 'POST', token: p2, body: linkBody })).status,
    ).toBe(409);

    expect(
      (await api(`/api/v1/care-links/${linkId}`, { method: 'DELETE', token: c2 })).status,
    ).toBe(403);
    expect(
      (await api(`/api/v1/care-links/${linkId}`, { method: 'DELETE', token: p2 })).status,
    ).toBe(204);
  });

  it('link role must match the linked user role → 422', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const resp = await api('/api/v1/care-links', {
      method: 'POST',
      token: p1,
      body: {
        patient_id: w.patient1,
        linked_user_email: 'caregiver@test.dev',
        relationship: 'x',
        role: 'clinician',
      },
    });
    expect(resp.status).toBe(422);
  });

  it('unauthenticated care-links → 401', async () => {
    expect((await api('/api/v1/care-links')).status).toBe(401);
  });

  it('staff cannot act on patients they are not linked to', async () => {
    const w = await seedWorld();
    const p1 = await login('patient1@test.dev');
    const p1Id = await myId(p1);
    void w;
    const c2 = await login('clinician2@test.dev');
    const resp = await api(`/api/v1/patients/${p1Id}`, { token: c2 });
    expect(resp.status).toBe(403);
    expect(((await resp.json()) as { detail: string }).detail).toBe('Not linked to this patient');
  });
});
