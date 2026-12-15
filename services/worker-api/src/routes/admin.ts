/** Admin operations — port of app/api/routes/admin.py, plus a guarded
 * seed endpoint used to load demo data into D1 (prototype convenience —
 * there is no CLI script path against a remote D1). */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { authMiddleware, requireRole, user } from '../auth';
import { runInactivityCheck } from '../alerts';
import { runSeed, SEED_PASSWORD } from '../seed';
import type { UserRow } from '../db';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();

app.post('/check-inactivity', authMiddleware, async (c) => {
  const u = user(c);
  requireRole(u, 'admin');
  const [checked, created] = await runInactivityCheck(c.env);
  return c.json({ patients_checked: checked, alerts_created: created });
});

// Idempotent demo seed. Enabled only when the SEED_TOKEN secret is set;
// callers pass it in the X-Seed-Token header. NOT part of the FastAPI
// contract — an extra convenience route.
app.post('/seed', async (c) => {
  const expected = c.env.SEED_TOKEN;
  if (!expected) httpError(404, 'Not Found'); // disabled — pretend it doesn't exist
  if (c.req.header('X-Seed-Token') !== expected) httpError(403, 'Invalid seed token');
  const result = await runSeed(c.env.DB);
  return c.json({ seeded: true, password: SEED_PASSWORD, users: result.users });
});

export default app;
