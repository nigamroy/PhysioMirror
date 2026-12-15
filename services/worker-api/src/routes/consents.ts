/** Consent records — port of app/api/routes/consents.py. */

import { Hono } from 'hono';
import type { Env } from '../env';
import { authMiddleware, user } from '../auth';
import { all, consentOut, nowIso, one, uuid, type ConsentRow, type UserRow } from '../db';
import { body, reqBool, reqStr } from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();
app.use(authMiddleware);

app.post('/', async (c) => {
  const u = user(c);
  const b = await body(c);
  const consentType = reqStr(b.consent_type, 'consent_type', { min: 1, max: 64 });
  const granted = reqBool(b.granted, 'granted');
  const version = reqStr(b.version, 'version', { min: 1, max: 32 });

  const id = uuid();
  await c.env.DB.prepare(
    `INSERT INTO consents (id, user_id, consent_type, granted, version, timestamp)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, u.id, consentType, granted ? 1 : 0, version, nowIso())
    .run();
  const row = (await one<ConsentRow>(
    c.env.DB.prepare('SELECT * FROM consents WHERE id = ?').bind(id),
  ))!;
  return c.json(consentOut(row), 201);
});

app.get('/', async (c) => {
  const u = user(c);
  const rows = await all<ConsentRow>(
    c.env.DB.prepare('SELECT * FROM consents WHERE user_id = ? ORDER BY timestamp').bind(u.id),
  );
  return c.json(rows.map(consentOut));
});

export default app;
