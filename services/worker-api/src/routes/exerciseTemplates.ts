/** Exercise templates — read-only catalogue. Port of exercise_templates.py. */

import { Hono } from 'hono';
import { httpError } from '../errors';
import type { Env } from '../env';
import { authMiddleware } from '../auth';
import { all, exerciseTemplateOut, one, type ExerciseTemplateRow, type UserRow } from '../db';
import { isUuid } from '../validate';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();
app.use(authMiddleware);

app.get('/', async (c) => {
  const templates = await all<ExerciseTemplateRow>(
    c.env.DB.prepare('SELECT * FROM exercise_templates ORDER BY key'),
  );
  return c.json(templates.map(exerciseTemplateOut));
});

// {template_id} accepts a UUID or the stable `key` (e.g. 'heel_slide').
app.get('/:template_id', async (c) => {
  const ident = c.req.param('template_id');
  const template = isUuid(ident)
    ? await one<ExerciseTemplateRow>(
        c.env.DB.prepare('SELECT * FROM exercise_templates WHERE id = ?').bind(ident.toLowerCase()),
      )
    : await one<ExerciseTemplateRow>(
        c.env.DB.prepare('SELECT * FROM exercise_templates WHERE key = ?').bind(ident),
      );
  if (template === null) httpError(404, 'Exercise template not found');
  return c.json(exerciseTemplateOut(template));
});

export default app;
