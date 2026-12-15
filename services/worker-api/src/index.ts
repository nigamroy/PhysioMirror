/** PhysioMirror API on Cloudflare Workers — port of the FastAPI app
 * (services/api) to Hono + D1. Mounted contract: all paths under /api/v1
 * must match services/api/openapi.json field-for-field.
 */

import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { Env } from './env';
import { ApiError } from './errors';
import type { UserRow } from './db';
import authRoutes from './routes/auth';
import patientsRoutes from './routes/patients';
import careLinksRoutes from './routes/careLinks';
import exerciseTemplatesRoutes from './routes/exerciseTemplates';
import plansRoutes from './routes/plans';
import sessionsRoutes from './routes/sessions';
import painRoutes from './routes/pain';
import alertsRoutes from './routes/alerts';
import analyticsRoutes from './routes/analytics';
import meRoutes from './routes/me';
import consentsRoutes from './routes/consents';
import adminRoutes from './routes/admin';
import aiRoutes from './routes/ai';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();

// Permissive CORS for the prototype — the Next.js dashboard runs on a
// different origin. Preflight handled by the middleware for all routes.
app.use(
  '*',
  cors({
    origin: '*',
    allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowHeaders: ['*'],
    maxAge: 86400,
  }),
);

// FastAPI-style error envelope: {"detail": ...}
app.onError((err, c) => {
  if (err instanceof ApiError) {
    return c.json({ detail: err.detail }, err.status as 400);
  }
  console.error('Unhandled error:', err);
  return c.json({ detail: 'Internal Server Error' }, 500);
});

app.notFound((c) => c.json({ detail: 'Not Found' }, 404));

// Unversioned healthcheck (container healthchecks, no DB).
app.get('/health', (c) => c.json({ status: 'ok' }));

const api = new Hono<AppEnv>();
api.get('/health', (c) => c.json({ status: 'ok' }));
api.route('/auth', authRoutes);
api.route('/patients', patientsRoutes);
api.route('/care-links', careLinksRoutes);
api.route('/exercise-templates', exerciseTemplatesRoutes);
api.route('/plans', plansRoutes);
api.route('/sessions', sessionsRoutes);
api.route('/pain-entries', painRoutes);
api.route('/alerts', alertsRoutes);
api.route('/analytics', analyticsRoutes);
api.route('/me', meRoutes);
api.route('/consents', consentsRoutes);
api.route('/admin', adminRoutes);
api.route('/ai', aiRoutes);

app.route('/api/v1', api);

export default app;
