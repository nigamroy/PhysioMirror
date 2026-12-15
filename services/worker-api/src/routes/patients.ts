/** Patient listing / detail / profile — port of app/api/routes/patients.py. */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, user } from '../auth';
import {
  all,
  one,
  patientOut,
  patientProfileOut,
  nowIso,
  uuid,
  type PatientProfileRow,
  type UserRow,
} from '../db';
import { body, optStr, pathUuid, reqDate } from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();
app.use(authMiddleware);

async function profileFor(db: D1Database, patientId: string): Promise<PatientProfileRow | null> {
  return one<PatientProfileRow>(
    db.prepare('SELECT * FROM patient_profiles WHERE user_id = ?').bind(patientId),
  );
}

app.get('/', async (c) => {
  const u = user(c);
  if (u.role === 'patient') httpError(403, 'Use /auth/me');

  let patients: UserRow[];
  if (u.role === 'admin') {
    patients = await all<UserRow>(c.env.DB.prepare("SELECT * FROM users WHERE role = 'patient'"));
  } else {
    patients = await all<UserRow>(
      c.env.DB.prepare(
        `SELECT u.* FROM users u
         JOIN care_links cl ON cl.patient_id = u.id
         WHERE cl.linked_user_id = ?`,
      ).bind(u.id),
    );
  }

  const out = [];
  for (const p of patients) {
    out.push(patientOut(p, await profileFor(c.env.DB, p.id)));
  }
  return c.json(out);
});

app.get('/:patient_id', async (c) => {
  const u = user(c);
  const patientId = pathUuid(c, 'patient_id');
  await assertPatientAccess(c.env.DB, u, patientId);

  const patient = await one<UserRow>(
    c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(patientId),
  );
  if (patient === null || patient.role !== 'patient') httpError(404, 'Patient not found');
  return c.json(patientOut(patient, await profileFor(c.env.DB, patient.id)));
});

app.patch('/:patient_id/profile', async (c) => {
  const u = user(c);
  const patientId = pathUuid(c, 'patient_id');
  await assertPatientAccess(c.env.DB, u, patientId);

  const b = await body(c);
  const surgeryType = optStr(b.surgery_type, 'surgery_type', { max: 255 });
  const surgeryDate =
    b.surgery_date === undefined || b.surgery_date === null
      ? null
      : reqDate(b.surgery_date, 'surgery_date');
  const notes = optStr(b.notes, 'notes');

  if (u.role === 'caregiver') httpError(403, 'Caregivers are read-only');

  const patient = await one<UserRow>(
    c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(patientId),
  );
  if (patient === null || patient.role !== 'patient') httpError(404, 'Patient not found');

  let profile = await profileFor(c.env.DB, patient.id);
  const now = nowIso();
  if (profile === null) {
    await c.env.DB.prepare(
      `INSERT INTO patient_profiles (id, user_id, surgery_type, surgery_date, notes, created_at, updated_at)
       VALUES (?, ?, NULL, NULL, NULL, ?, ?)`,
    )
      .bind(uuid(), patient.id, now, now)
      .run();
    profile = await profileFor(c.env.DB, patient.id);
  }

  const newSurgeryType = surgeryType ?? profile!.surgery_type;
  const newSurgeryDate = surgeryDate ?? profile!.surgery_date;
  const newNotes = notes ?? profile!.notes;
  await c.env.DB.prepare(
    'UPDATE patient_profiles SET surgery_type = ?, surgery_date = ?, notes = ?, updated_at = ? WHERE id = ?',
  )
    .bind(newSurgeryType, newSurgeryDate, newNotes, now, profile!.id)
    .run();

  return c.json(patientOut(patient, await profileFor(c.env.DB, patient.id)));
});

export default app;
