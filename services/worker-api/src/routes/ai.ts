/** AI endpoints — Workers AI features for the rehab app (research prototype).
 *
 * Clinician-supervised home rehab: ALL AI output is informational only and
 * every prompt instructs the model never to give medical advice, diagnosis,
 * prescriptions, or exercise/medication changes.
 *
 * Transport: /chat, /session-summary and /clinician-brief stream server-sent
 * events (meta / thinking / tool / token / done / error); /insights and
 * /motivation stay plain JSON (short cached outputs). Once a stream starts
 * the HTTP status is already 200, so failures surface in-band as 'error'
 * events rather than HTTP error codes.
 */

import { Hono } from 'hono';
import { ApiError, httpError } from '../errors';
import type { Env } from '../env';
import { assertPatientAccess, authMiddleware, requireRole, user } from '../auth';
import {
  all,
  nowIso,
  one,
  parseJson,
  type AlertRow,
  type PainEntryRow,
  type PlanItemRow,
  type PlanRow,
  type RepResultRow,
  type SessionRow,
  type UserRow,
} from '../db';
import { body, optEnum, reqEnum, reqStr, reqUuid } from '../validate';
import {
  AiUnavailable,
  runLLM,
  runLLMStream,
  safetyClassify,
  type ChatMessage,
  type SseEmit,
} from '../ai';
import { CHAT_TOOLS, executeChatTool } from '../aiTools';

type AppEnv = { Bindings: Env; Variables: { user: UserRow } };

const LOCALES = ['en', 'hi', 'mr'] as const;
type Locale = (typeof LOCALES)[number];

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const app = new Hono<AppEnv>();
app.use(authMiddleware);

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** AI exhaustion after the full fallback chain → 503 with a machine-readable
 * code inside the codebase's {detail} envelope (JSON endpoints only). */
function ai503(err: unknown): never {
  if (err instanceof AiUnavailable) {
    throw new ApiError(503, { code: 'ai_unavailable', message: 'AI service unavailable' });
  }
  throw err;
}

/** Wrap an async SSE producer in a `text/event-stream` Response. Frames are
 * `event: <name>\ndata: <json>\n\n`. Anything thrown inside `run` is converted
 * to a terminal 'error' event — the HTTP status is already committed to 200
 * once streaming begins, so failures can only be reported in-band. */
function sse(run: (emit: SseEmit) => void | Promise<void>): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const emit: SseEmit = (event, data) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };
      try {
        await run(emit);
      } catch (err) {
        console.error('AI SSE pipeline error:', err);
        try {
          emit('error', { code: 'internal_error', message: 'AI stream failed' });
        } catch {
          // Controller already closed/errored — nothing more to send.
        }
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed.
        }
      }
    },
  });
  return new Response(stream, {
    headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' },
  });
}

/** Translate chain-exhaustion into an SSE 'error' event (in-band 503). */
function emitAiError(emit: SseEmit, err: unknown): void {
  if (err instanceof AiUnavailable) {
    emit('error', { code: 'ai_unavailable', message: 'AI service unavailable' });
    return;
  }
  throw err;
}

interface CacheRow {
  key: string;
  payload: string;
  created_at: string;
}

/** Read a still-fresh ai_cache row (created within `ttlMs`), else null. */
async function cacheGet(db: D1Database, key: string, ttlMs: number): Promise<CacheRow | null> {
  const row = await one<CacheRow>(db.prepare('SELECT * FROM ai_cache WHERE key = ?').bind(key));
  if (row === null) return null;
  const cutoff = new Date(Date.now() - ttlMs).toISOString();
  return row.created_at >= cutoff ? row : null;
}

async function cachePut(db: D1Database, key: string, payload: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO ai_cache (key, payload, created_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, created_at = excluded.created_at`,
    )
    .bind(key, payload, nowIso())
    .run();
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

function localeName(locale: Locale): string {
  return locale === 'hi' ? 'Hindi' : locale === 'mr' ? 'Marathi' : 'English';
}

// ---------------------------------------------------------------------------
// POST /session-summary — per-session LLM summary, cached in ai_summaries.
// ---------------------------------------------------------------------------

interface SessionMetrics {
  exercise: string;
  side: string;
  reps_completed: number;
  reps_target: number | null;
  valid_reps: number;
  violations: number;
  peak_angle: number | null;
  mean_peak_angle: number | null;
  pain_before: number | null;
  pain_after: number | null;
  duration_minutes: number | null;
}

async function sessionMetrics(db: D1Database, session: SessionRow): Promise<SessionMetrics> {
  const reps = await all<RepResultRow>(
    db
      .prepare('SELECT * FROM rep_results WHERE session_id = ? ORDER BY rep_index')
      .bind(session.id),
  );
  const peaks = reps.map((r) => r.peak_angle).filter((a): a is number => a !== null);
  const violations = reps.reduce((n, r) => n + parseJson<unknown[]>(r.violations, []).length, 0);

  let exercise = 'exercise session';
  let side = 'both';
  let repsTarget: number | null = null;
  if (session.plan_item_id !== null) {
    const item = await one<PlanItemRow>(
      db.prepare('SELECT * FROM plan_items WHERE id = ?').bind(session.plan_item_id),
    );
    if (item !== null) {
      side = item.side;
      repsTarget = item.sets * item.reps;
      const tpl = await one<{ key: string }>(
        db
          .prepare('SELECT key FROM exercise_templates WHERE id = ?')
          .bind(item.exercise_template_id),
      );
      if (tpl !== null) exercise = tpl.key;
    }
  }

  const pain = await all<PainEntryRow>(
    db.prepare('SELECT * FROM pain_entries WHERE session_id = ?').bind(session.id),
  );
  const painBefore = pain.find((p) => p.timing === 'before')?.score ?? null;
  const painAfter = pain.find((p) => p.timing === 'after')?.score ?? null;

  let durationMinutes: number | null = null;
  if (session.ended_at !== null) {
    const ms = Date.parse(session.ended_at) - Date.parse(session.started_at);
    if (ms > 0) durationMinutes = Math.round(ms / 60_000);
  }

  return {
    exercise,
    side,
    reps_completed: reps.length,
    reps_target: repsTarget,
    valid_reps: reps.filter((r) => r.valid !== 0).length,
    violations,
    peak_angle: peaks.length > 0 ? Math.max(...peaks) : null,
    mean_peak_angle:
      peaks.length > 0
        ? Math.round((peaks.reduce((a, b) => a + b, 0) / peaks.length) * 10) / 10
        : null,
    pain_before: painBefore,
    pain_after: painAfter,
    duration_minutes: durationMinutes,
  };
}

app.post('/session-summary', async (c) => {
  const u = user(c);
  const b = await body(c);
  const sessionId = reqUuid(b.session_id, 'session_id');

  const session = await one<SessionRow>(
    c.env.DB.prepare('SELECT * FROM sessions WHERE id = ?').bind(sessionId),
  );
  if (session === null) httpError(404, 'Session not found');
  await assertPatientAccess(c.env.DB, u, session.patient_id);

  interface SummaryRow {
    session_id: string;
    summary: string;
    model: string;
    created_at: string;
  }
  const cached = await one<SummaryRow>(
    c.env.DB.prepare('SELECT * FROM ai_summaries WHERE session_id = ?').bind(sessionId),
  );
  if (cached !== null) {
    // Cache hit → one full-text 'token' + 'done'; no model call.
    return sse((emit) => {
      emit('token', { delta: cached.summary });
      emit('done', {
        text: cached.summary,
        cached: true,
        model: cached.model,
        generated_at: cached.created_at,
      });
    });
  }

  const metrics = await sessionMetrics(c.env.DB, session);
  return sse(async (emit) => {
    try {
      const result = await runLLMStream(
        c.env,
        {
          system:
            'You are a supportive rehab coaching assistant summarizing a completed exercise ' +
            'session for a patient. This is a clinician-supervised research prototype — output ' +
            'is informational only, never medical advice. 2-4 short sentences, plain language, ' +
            'encouraging, factual to the numbers. Never give medical advice, diagnosis, or tell ' +
            'the user to change medication or exercises; suggest messaging their clinician for ' +
            'concerns. End with no questions.',
          messages: [
            {
              role: 'user',
              content: `Session metrics (JSON): ${JSON.stringify(metrics)}`,
            },
          ],
          maxTokens: 512,
        },
        emit,
      );

      const createdAt = nowIso();
      await c.env.DB.prepare(
        `INSERT INTO ai_summaries (session_id, summary, model, created_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(session_id) DO NOTHING`,
      )
        .bind(sessionId, result.text, result.model, createdAt)
        .run();

      emit('done', {
        text: result.text,
        cached: false,
        model: result.model,
        generated_at: createdAt,
      });
    } catch (err) {
      emitAiError(emit, err);
    }
  });
});

// ---------------------------------------------------------------------------
// GET /insights — patient 7d-vs-prior-7d coaching insights, cached 6h.
// ---------------------------------------------------------------------------

interface WindowStats {
  sessions: number;
  reps: number;
  pain_avg: number | null;
  per_exercise: { exercise: string; sessions: number; mean_peak_angle: number | null }[];
}

async function windowStats(
  db: D1Database,
  patientId: string,
  fromIso: string,
  toIso: string,
): Promise<WindowStats> {
  const sessions = await all<SessionRow>(
    db
      .prepare('SELECT * FROM sessions WHERE patient_id = ? AND started_at >= ? AND started_at < ?')
      .bind(patientId, fromIso, toIso),
  );
  let reps = 0;
  const perExercise = new Map<string, { sessions: number; angles: number[] }>();
  for (const s of sessions) {
    const repRows = await all<RepResultRow>(
      db.prepare('SELECT * FROM rep_results WHERE session_id = ?').bind(s.id),
    );
    reps += repRows.length;
    let exercise = 'exercise';
    if (s.plan_item_id !== null) {
      const row = await one<{ key: string }>(
        db
          .prepare(
            `SELECT t.key FROM plan_items pi
             JOIN exercise_templates t ON t.id = pi.exercise_template_id
             WHERE pi.id = ?`,
          )
          .bind(s.plan_item_id),
      );
      if (row !== null) exercise = row.key;
    }
    const agg = perExercise.get(exercise) ?? { sessions: 0, angles: [] };
    agg.sessions += 1;
    for (const r of repRows) if (r.peak_angle !== null) agg.angles.push(r.peak_angle);
    perExercise.set(exercise, agg);
  }

  const painRows = await all<{ score: number }>(
    db
      .prepare(
        'SELECT score FROM pain_entries WHERE patient_id = ? AND created_at >= ? AND created_at < ?',
      )
      .bind(patientId, fromIso, toIso),
  );
  const painAvg =
    painRows.length > 0
      ? Math.round((painRows.reduce((a, r) => a + r.score, 0) / painRows.length) * 10) / 10
      : null;

  return {
    sessions: sessions.length,
    reps,
    pain_avg: painAvg,
    per_exercise: [...perExercise.entries()].map(([exercise, a]) => ({
      exercise,
      sessions: a.sessions,
      mean_peak_angle:
        a.angles.length > 0
          ? Math.round((a.angles.reduce((x, y) => x + y, 0) / a.angles.length) * 10) / 10
          : null,
    })),
  };
}

/** Consecutive days (ending today) with at least one session. */
async function streakDays(db: D1Database, patientId: string): Promise<number> {
  const rows = await all<{ d: string }>(
    db
      .prepare(
        `SELECT DISTINCT substr(started_at, 1, 10) AS d FROM sessions
         WHERE patient_id = ? AND started_at >= ? ORDER BY d DESC`,
      )
      .bind(patientId, isoDaysAgo(60)),
  );
  const days = new Set(rows.map((r) => r.d));
  let streak = 0;
  const cursor = new Date();
  // Today may not have a session yet — count back from yesterday if so.
  const todayStr = cursor.toISOString().slice(0, 10);
  if (!days.has(todayStr)) cursor.setTime(cursor.getTime() - DAY_MS);
  while (days.has(cursor.toISOString().slice(0, 10))) {
    streak += 1;
    cursor.setTime(cursor.getTime() - DAY_MS);
  }
  return streak;
}

app.get('/insights', async (c) => {
  const u = user(c);
  requireRole(u, 'patient');
  const locale = reqEnum(c.req.query('locale') ?? 'en', 'locale', LOCALES);

  const key = `insights:${u.id}:${locale}`;
  const cached = await cacheGet(c.env.DB, key, 6 * HOUR_MS);
  if (cached !== null) return c.json(parseJson(cached.payload, {}));

  const [recent, prior, streak] = [
    await windowStats(c.env.DB, u.id, isoDaysAgo(7), nowIso()),
    await windowStats(c.env.DB, u.id, isoDaysAgo(14), isoDaysAgo(7)),
    await streakDays(c.env.DB, u.id),
  ];

  const result = await runLLM(c.env, {
    system:
      'You are a rehab coaching assistant giving a patient their weekly progress insights. ' +
      'This is a clinician-supervised research prototype — output is informational only, ' +
      'never medical advice. Reply in ' +
      localeName(locale) +
      '. Return STRICT JSON: {"insights":[{"title":"...","body":"..."}]} with 2-3 insights. ' +
      'Each title ≤ 6 words, each body 1-2 short sentences, plain language, encouraging, ' +
      'factual to the numbers. Never give medical advice or tell the user to change ' +
      'medication or exercises; suggest messaging their clinician for concerns.',
    messages: [
      {
        role: 'user',
        content:
          `Last 7 days (JSON): ${JSON.stringify(recent)}\n` +
          `Prior 7 days (JSON): ${JSON.stringify(prior)}\n` +
          `Current streak (days with ≥1 session): ${streak}`,
      },
    ],
    maxTokens: 640,
  }).catch(ai503);

  interface Insight {
    title: string;
    body: string;
  }
  let insights: Insight[] = [];
  try {
    const parsed = parseJson<{ insights?: Insight[] }>(result.text, {});
    if (Array.isArray(parsed.insights)) {
      insights = parsed.insights
        .filter((i) => typeof i?.title === 'string' && typeof i?.body === 'string')
        .slice(0, 3);
    }
  } catch {
    // fall through — handled below
  }
  // Unparseable output must never reach the patient: surface as
  // ai_unavailable so the client hides the card rather than rendering
  // raw model text.
  if (insights.length === 0) return ai503(new AiUnavailable('unparseable insights output'));

  const payload = {
    insights,
    generated_at: nowIso(),
    model: result.model,
  };
  await cachePut(c.env.DB, key, JSON.stringify(payload));
  return c.json(payload);
});

// ---------------------------------------------------------------------------
// POST /chat — patient coaching chat, SSE-streamed, with llama-guard
// pre-check and patient-scoped tool calling (plan / sessions / pain / progress).
// ---------------------------------------------------------------------------

const CHAT_REFUSAL =
  "I can't help with that — this coach only covers exercise technique, positioning, and " +
  'motivation inside the rehab app. For anything medical or about your symptoms, please ' +
  'contact your care team.';

app.post('/chat', async (c) => {
  const u = user(c);
  requireRole(u, 'patient');
  const b = await body(c);
  const rawMessages = b.messages;
  if (!Array.isArray(rawMessages)) {
    httpError(422, 'messages must be a list');
  }
  const messages: ChatMessage[] = [];
  for (const [idx, raw] of (rawMessages as unknown[]).slice(-12).entries()) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      httpError(422, `messages.${idx} must be an object`);
    }
    const m = raw as Record<string, unknown>;
    const role = reqEnum(m.role, `messages.${idx}.role`, ['user', 'assistant'] as const);
    const content = reqStr(m.content, `messages.${idx}.content`, { min: 1, max: 4000 });
    messages.push({ role, content });
  }
  if (messages.length === 0) httpError(422, 'messages must not be empty');

  return sse(async (emit) => {
    // llama-guard screens the last user turn before any generation — a block
    // is an in-band 'error' event, not an HTTP error (status is already 200).
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    if (lastUser !== undefined && typeof lastUser.content === 'string') {
      const verdict = await safetyClassify(c.env, lastUser.content);
      if (verdict === 'unsafe') {
        emit('error', { code: 'content_blocked', message: CHAT_REFUSAL });
        return;
      }
    }

    try {
      const result = await runLLMStream(
        c.env,
        {
          system:
            'You are PhysioMirror Coach inside a clinician-supervised home rehab app ' +
            "(research prototype, not a medical device). Answer questions about the app's " +
            'exercise technique, positioning, and motivation. Output is informational only. ' +
            "You may call the provided tools to look up the patient's current exercise " +
            'plan, recent sessions, pain log, and 30-day progress — use them when the ' +
            'answer depends on their data, and summarize the results in plain language. ' +
            'Never diagnose, prescribe, change exercise parameters, or comment on medication. ' +
            'If the user mentions severe/new pain, dizziness, wound issues, or asks for ' +
            'medical advice → tell them to stop and contact their care team, briefly. ' +
            'Keep answers under 120 words, friendly.',
          messages,
          maxTokens: 512,
          tools: CHAT_TOOLS,
          executeTool: (name, args) => executeChatTool(c.env.DB, u.id, name, args),
        },
        emit,
      );
      emit('done', { finish_reason: result.finishReason });
    } catch (err) {
      emitAiError(emit, err);
    }
  });
});

// ---------------------------------------------------------------------------
// POST /motivation — single localized motivational line, cached 1h.
// ---------------------------------------------------------------------------

app.post('/motivation', async (c) => {
  const u = user(c);
  requireRole(u, 'patient');
  const b = await body(c);
  const locale = optEnum(b.locale, 'locale', LOCALES, 'en');

  const key = `motivation:${u.id}:${locale}`;
  const cached = await cacheGet(c.env.DB, key, HOUR_MS);
  if (cached !== null) return c.json(parseJson(cached.payload, {}));

  const result = await runLLM(c.env, {
    system:
      'You are a rehab coaching assistant. Write ONE short motivational line for a ' +
      'patient doing clinician-supervised home rehab (research prototype — ' +
      'informational only, never medical advice). Reply in ' +
      localeName(locale) +
      '. One sentence, ≤ 20 words, warm, no questions, no medical claims.',
    messages: [{ role: 'user', content: 'One motivational line please.' }],
    maxTokens: 512,
  }).catch(ai503);

  const payload = { message: result.text, model: result.model };
  await cachePut(c.env.DB, key, JSON.stringify(payload));
  return c.json(payload);
});

// ---------------------------------------------------------------------------
// POST /clinician-brief — 14-day clinical handoff draft, cached 1h.
// ---------------------------------------------------------------------------

app.post('/clinician-brief', async (c) => {
  const u = user(c);
  requireRole(u, 'clinician');
  const b = await body(c);
  const patientId = reqUuid(b.patient_id, 'patient_id');
  await assertPatientAccess(c.env.DB, u, patientId);

  const key = `brief:${u.id}:${patientId}`;
  const cached = await cacheGet(c.env.DB, key, HOUR_MS);
  if (cached !== null) {
    // Cache hit → one full-text 'token' + 'done'; no model call.
    const payload = parseJson<{ brief?: string; generated_at?: string; model?: string }>(
      cached.payload,
      {},
    );
    return sse((emit) => {
      emit('token', { delta: payload.brief ?? '' });
      emit('done', {
        text: payload.brief ?? '',
        cached: true,
        model: payload.model ?? null,
        generated_at: payload.generated_at ?? cached.created_at,
      });
    });
  }

  const fromIso = isoDaysAgo(14);

  // Adherence: completed sessions vs planned (plan overlap × frequency).
  const plans = await all<PlanRow>(
    c.env.DB.prepare(
      `SELECT * FROM plans WHERE patient_id = ?
       AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)`,
    ).bind(patientId, nowIso().slice(0, 10), fromIso.slice(0, 10)),
  );
  let planned = 0;
  for (const plan of plans) {
    const start = plan.start_date > fromIso.slice(0, 10) ? plan.start_date : fromIso.slice(0, 10);
    const end = plan.end_date ?? nowIso().slice(0, 10);
    const days = Math.max(
      Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS) + 1,
      0,
    );
    const items = await all<PlanItemRow>(
      c.env.DB.prepare('SELECT * FROM plan_items WHERE plan_id = ?').bind(plan.id),
    );
    for (const item of items) {
      planned += item.frequency_per_day * days;
    }
  }
  const sessions = await all<SessionRow>(
    c.env.DB.prepare(
      'SELECT * FROM sessions WHERE patient_id = ? AND started_at >= ? ORDER BY started_at',
    ).bind(patientId, fromIso),
  );
  const completed = sessions.filter((s) => s.completed !== 0).length;
  const adherencePct = planned > 0 ? Math.round((100 * completed) / planned) : null;

  // ROM per exercise: first-half vs second-half mean peak angle over 14d.
  const romByExercise = new Map<string, { first: number[]; second: number[] }>();
  const midIso = isoDaysAgo(7);
  for (const s of sessions) {
    let exercise = 'exercise';
    if (s.plan_item_id !== null) {
      const row = await one<{ key: string }>(
        c.env.DB.prepare(
          `SELECT t.key FROM plan_items pi
           JOIN exercise_templates t ON t.id = pi.exercise_template_id
           WHERE pi.id = ?`,
        ).bind(s.plan_item_id),
      );
      if (row !== null) exercise = row.key;
    }
    const repRows = await all<RepResultRow>(
      c.env.DB.prepare('SELECT * FROM rep_results WHERE session_id = ?').bind(s.id),
    );
    const peaks = repRows.map((r) => r.peak_angle).filter((a): a is number => a !== null);
    if (peaks.length === 0) continue;
    const bucket = romByExercise.get(exercise) ?? { first: [], second: [] };
    const mean = peaks.reduce((x, y) => x + y, 0) / peaks.length;
    if (s.started_at < midIso) bucket.first.push(mean);
    else bucket.second.push(mean);
    romByExercise.set(exercise, bucket);
  }
  const romTrend = [...romByExercise.entries()].map(([exercise, b]) => {
    const avg = (xs: number[]) =>
      xs.length > 0 ? Math.round((xs.reduce((x, y) => x + y, 0) / xs.length) * 10) / 10 : null;
    const first = avg(b.first);
    const second = avg(b.second);
    return {
      exercise,
      week1_mean_peak_angle: first,
      week2_mean_peak_angle: second,
      delta: first !== null && second !== null ? Math.round((second - first) * 10) / 10 : null,
    };
  });

  // Pain: recent 7d vs prior 7d (avg + max).
  const painRows = await all<PainEntryRow>(
    c.env.DB.prepare('SELECT * FROM pain_entries WHERE patient_id = ? AND created_at >= ?').bind(
      patientId,
      fromIso,
    ),
  );
  const painStats = (rows: PainEntryRow[]) =>
    rows.length === 0
      ? { avg: null, max: null }
      : {
          avg: Math.round((rows.reduce((a, r) => a + r.score, 0) / rows.length) * 10) / 10,
          max: Math.max(...rows.map((r) => r.score)),
        };
  const painRecent = painStats(painRows.filter((r) => r.created_at >= midIso));
  const painPrior = painStats(painRows.filter((r) => r.created_at < midIso));

  // Unacknowledged alerts.
  const alerts = await all<AlertRow>(
    c.env.DB.prepare('SELECT * FROM alerts WHERE patient_id = ? AND acknowledged_by IS NULL').bind(
      patientId,
    ),
  );
  const alertSeverities = alerts.reduce<Record<string, number>>((acc, a) => {
    acc[a.severity] = (acc[a.severity] ?? 0) + 1;
    return acc;
  }, {});

  const metrics = {
    window_days: 14,
    planned_sessions: planned,
    completed_sessions: completed,
    adherence_pct: adherencePct,
    rom_trend_per_exercise: romTrend,
    pain_recent_7d: painRecent,
    pain_prior_7d: painPrior,
    pain_avg_delta:
      painRecent.avg !== null && painPrior.avg !== null
        ? Math.round((painRecent.avg - painPrior.avg) * 10) / 10
        : null,
    unacknowledged_alerts: alerts.length,
    alert_severities: alertSeverities,
  };

  return sse(async (emit) => {
    try {
      const result = await runLLMStream(
        c.env,
        {
          system:
            'You are drafting a clinical handoff brief for a clinician reviewing a ' +
            "patient's home rehab data. This is a clinician-supervised research " +
            'prototype — an AI-generated draft for clinician review, informational ' +
            'only, never medical advice. Factual, bullet-style, flag what needs ' +
            'attention (adherence drops, ROM regression, pain increase, unacknowledged ' +
            'alerts). Do not diagnose or recommend treatment changes.',
          messages: [
            { role: 'user', content: `14-day metrics (JSON): ${JSON.stringify(metrics)}` },
          ],
          maxTokens: 640,
        },
        emit,
      );

      const generatedAt = nowIso();
      await cachePut(
        c.env.DB,
        key,
        JSON.stringify({ brief: result.text, generated_at: generatedAt, model: result.model }),
      );
      emit('done', {
        text: result.text,
        cached: false,
        model: result.model,
        generated_at: generatedAt,
      });
    } catch (err) {
      emitAiError(emit, err);
    }
  });
});

export default app;
