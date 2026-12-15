/** Account self-service — port of app/api/routes/me.py.
 * GET /me/export (full JSON dump of the caller's data) and DELETE /me
 * (hard delete; FK cascades erase owned rows — DPDP-style erasure).
 */

import { Hono } from 'hono';
import type { Env } from '../env';
import { authMiddleware, user } from '../auth';
import {
  all,
  one,
  parseJson,
  type CareLinkRow,
  type ClinicianProfileRow,
  type ConsentRow,
  type PainEntryRow,
  type PatientProfileRow,
  type PlanItemRow,
  type PlanRow,
  type RepResultRow,
  type SessionRow,
  type UserRow,
} from '../db';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const app = new Hono<AppEnv>();
app.use(authMiddleware);

const JSON_COLUMNS = new Set([
  'definition',
  'parameter_overrides',
  'summary',
  'violations',
  'payload',
]);
const BOOL_COLUMNS = new Set(['completed', 'valid', 'granted']);

/** Serialize a row like routes/me.py:_row_dump — JSON columns are decoded,
 * 0/1 booleans become true/false, everything else is already JSON-safe. */
function rowDump(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (JSON_COLUMNS.has(k)) out[k] = parseJson(v as string, k === 'violations' ? [] : {});
    else if (BOOL_COLUMNS.has(k)) out[k] = v !== 0 && v !== null;
    else out[k] = v;
  }
  return out;
}

app.get('/export', async (c) => {
  const u = user(c);
  const data: Record<string, unknown> = { user: rowDump(u as unknown as Record<string, unknown>) };

  if (u.role === 'patient') {
    const profile = await one<PatientProfileRow>(
      c.env.DB.prepare('SELECT * FROM patient_profiles WHERE user_id = ?').bind(u.id),
    );
    if (profile !== null) data.profile = rowDump(profile as unknown as Record<string, unknown>);
  } else {
    const profile = await one<ClinicianProfileRow>(
      c.env.DB.prepare('SELECT * FROM clinician_profiles WHERE user_id = ?').bind(u.id),
    );
    if (profile !== null) data.profile = rowDump(profile as unknown as Record<string, unknown>);
  }

  const linksAsPatient = await all<CareLinkRow>(
    c.env.DB.prepare('SELECT * FROM care_links WHERE patient_id = ?').bind(u.id),
  );
  const linksAsLinked = await all<CareLinkRow>(
    c.env.DB.prepare('SELECT * FROM care_links WHERE linked_user_id = ?').bind(u.id),
  );
  data.care_links = {
    as_patient: linksAsPatient.map((l) => rowDump(l as unknown as Record<string, unknown>)),
    as_linked_user: linksAsLinked.map((l) => rowDump(l as unknown as Record<string, unknown>)),
  };

  const consents = await all<ConsentRow>(
    c.env.DB.prepare('SELECT * FROM consents WHERE user_id = ? ORDER BY timestamp').bind(u.id),
  );
  data.consents = consents.map((x) => rowDump(x as unknown as Record<string, unknown>));

  if (u.role === 'patient') {
    const plans = await all<PlanRow>(
      c.env.DB.prepare('SELECT * FROM plans WHERE patient_id = ?').bind(u.id),
    );
    const plansOut = [];
    for (const p of plans) {
      const items = await all<PlanItemRow>(
        c.env.DB.prepare(
          'SELECT * FROM plan_items WHERE plan_id = ? ORDER BY created_at, rowid',
        ).bind(p.id),
      );
      plansOut.push({
        ...rowDump(p as unknown as Record<string, unknown>),
        items: items.map((i) => rowDump(i as unknown as Record<string, unknown>)),
      });
    }
    data.plans = plansOut;

    const sessions = await all<SessionRow>(
      c.env.DB.prepare('SELECT * FROM sessions WHERE patient_id = ?').bind(u.id),
    );
    const sessionsOut = [];
    for (const s of sessions) {
      const reps = await all<RepResultRow>(
        c.env.DB.prepare('SELECT * FROM rep_results WHERE session_id = ? ORDER BY rep_index').bind(
          s.id,
        ),
      );
      sessionsOut.push({
        ...rowDump(s as unknown as Record<string, unknown>),
        rep_results: reps.map((r) => rowDump(r as unknown as Record<string, unknown>)),
      });
    }
    data.sessions = sessionsOut;

    const pain = await all<PainEntryRow>(
      c.env.DB.prepare('SELECT * FROM pain_entries WHERE patient_id = ?').bind(u.id),
    );
    data.pain_entries = pain.map((e) => rowDump(e as unknown as Record<string, unknown>));

    const alerts = await all<Record<string, unknown>>(
      c.env.DB.prepare('SELECT * FROM alerts WHERE patient_id = ?').bind(u.id),
    );
    data.alerts = alerts.map(rowDump);
  } else {
    // Non-patient roles: include data they authored.
    const authored = await all<PlanRow>(
      c.env.DB.prepare('SELECT * FROM plans WHERE clinician_id = ?').bind(u.id),
    );
    if (authored.length > 0) {
      const authoredOut = [];
      for (const p of authored) {
        const items = await all<PlanItemRow>(
          c.env.DB.prepare(
            'SELECT * FROM plan_items WHERE plan_id = ? ORDER BY created_at, rowid',
          ).bind(p.id),
        );
        authoredOut.push({
          ...rowDump(p as unknown as Record<string, unknown>),
          items: items.map((i) => rowDump(i as unknown as Record<string, unknown>)),
        });
      }
      data.plans_authored = authoredOut;
    }
  }

  return c.json(data);
});

app.delete('/', async (c) => {
  const u = user(c);
  // FK cascades erase owned rows; SET NULL keeps patient history elsewhere.
  await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(u.id).run();
  return c.body(null, 204);
});

export default app;
