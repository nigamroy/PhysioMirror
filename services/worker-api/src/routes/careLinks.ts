/** Care-link management — port of app/api/routes/care_links.py. */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, user } from '../auth';
import { all, careLinkOut, nowIso, one, uuid, type CareLinkRow, type UserRow } from '../db';
import { body, pathUuid, queryUuid, reqEnum, reqStr, reqUuid } from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const LINK_ROLES = ['clinician', 'caregiver'] as const;
const LINK_ROLE_TO_USER_ROLE: Record<(typeof LINK_ROLES)[number], string> = {
  clinician: 'clinician',
  caregiver: 'caregiver',
};

const app = new Hono<AppEnv>();
app.use(authMiddleware);

app.get('/', async (c) => {
  const u = user(c);
  const patientId = queryUuid(c, 'patient_id');

  let links: CareLinkRow[];
  if (u.role === 'patient') {
    links = await all<CareLinkRow>(
      c.env.DB.prepare('SELECT * FROM care_links WHERE patient_id = ?').bind(u.id),
    );
  } else if (u.role === 'admin') {
    if (patientId !== null) {
      await assertPatientAccess(c.env.DB, u, patientId);
      links = await all<CareLinkRow>(
        c.env.DB.prepare('SELECT * FROM care_links WHERE patient_id = ?').bind(patientId),
      );
    } else {
      links = await all<CareLinkRow>(c.env.DB.prepare('SELECT * FROM care_links'));
    }
  } else {
    // clinician / caregiver — only links where they are the linked user
    if (patientId !== null) {
      await assertPatientAccess(c.env.DB, u, patientId);
      links = await all<CareLinkRow>(
        c.env.DB.prepare(
          'SELECT * FROM care_links WHERE patient_id = ? AND linked_user_id = ?',
        ).bind(patientId, u.id),
      );
    } else {
      links = await all<CareLinkRow>(
        c.env.DB.prepare('SELECT * FROM care_links WHERE linked_user_id = ?').bind(u.id),
      );
    }
  }
  return c.json(links.map(careLinkOut));
});

app.post('/', async (c) => {
  const u = user(c);
  const b = await body(c);
  const patientId = reqUuid(b.patient_id, 'patient_id');
  const linkedEmail = reqStr(b.linked_user_email, 'linked_user_email').toLowerCase();
  const relationship = reqStr(b.relationship, 'relationship', { min: 1, max: 64 });
  const role = reqEnum(b.role, 'role', LINK_ROLES);

  if (u.role === 'caregiver') httpError(403, 'Caregivers are read-only');
  await assertPatientAccess(c.env.DB, u, patientId);

  const patient = await one<UserRow>(
    c.env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(patientId),
  );
  if (patient === null || patient.role !== 'patient') httpError(404, 'Patient not found');

  const linked = await one<UserRow>(
    c.env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(linkedEmail),
  );
  if (linked === null) httpError(404, 'Linked user not found');
  const expectedRole = LINK_ROLE_TO_USER_ROLE[role];
  if (linked.role !== expectedRole) {
    httpError(422, `Link role '${role}' requires a user with role '${expectedRole}'`);
  }

  const dup = await one<{ id: string }>(
    c.env.DB.prepare('SELECT id FROM care_links WHERE patient_id = ? AND linked_user_id = ?').bind(
      patientId,
      linked.id,
    ),
  );
  if (dup !== null) httpError(409, 'Care link already exists');

  const now = nowIso();
  const id = uuid();
  await c.env.DB.prepare(
    `INSERT INTO care_links (id, patient_id, linked_user_id, relationship, role, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, patientId, linked.id, relationship, role, now, now)
    .run();
  const link = (await one<CareLinkRow>(
    c.env.DB.prepare('SELECT * FROM care_links WHERE id = ?').bind(id),
  ))!;
  return c.json(careLinkOut(link), 201);
});

app.delete('/:link_id', async (c) => {
  const u = user(c);
  const linkId = pathUuid(c, 'link_id');
  const link = await one<CareLinkRow>(
    c.env.DB.prepare('SELECT * FROM care_links WHERE id = ?').bind(linkId),
  );
  if (link === null) httpError(404, 'Care link not found');
  const allowed = u.role === 'admin' || link.patient_id === u.id || link.linked_user_id === u.id;
  if (!allowed) httpError(403, 'Not part of this care link');
  await c.env.DB.prepare('DELETE FROM care_links WHERE id = ?').bind(linkId).run();
  return c.body(null, 204);
});

export default app;
