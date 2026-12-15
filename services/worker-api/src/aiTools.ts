/** Patient-scoped chat tools — the only functions the coaching model may call.
 *
 * Every tool executes against D1 with `patient_id` bound to the authenticated
 * user, so the model can never reach another patient's data. Results are
 * JSON-serializable and paired with a short human `preview` for the SSE
 * 'tool' done event.
 */

import { all, one } from './db';
import type { ToolDef } from './ai';

const DAY_MS = 24 * 3_600_000;

/** OpenAI-style tool schemas — sent only to models that accept `tools`
 * (glm-5.3-flash + llama-3.3-70b; kimi-k2.7-code gets none). */
export const CHAT_TOOLS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'get_todays_plan',
      description:
        "Get the patient's current active rehab plan: each exercise with side, sets, reps, " +
        'hold time, and daily frequency. Use when the user asks what to do today or about ' +
        'their prescribed exercises.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_recent_sessions',
      description:
        "List the patient's exercise sessions from the last N days: count, dates, completion, " +
        'and rep counts. Use for adherence or "did I train" questions.',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: 'integer',
            description: 'Look-back window in days (1-90).',
            default: 7,
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_pain_history',
      description:
        "Get the patient's logged pain scores from the last N days: latest score per timing " +
        '(before/after/adhoc) plus recent entries. Use when the user mentions pain. Never ' +
        'interpret scores medically — suggest contacting the care team for concerns.',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: 'integer',
            description: 'Look-back window in days (1-90).',
            default: 14,
          },
        },
        required: [],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_progress_summary',
      description:
        "Summarize the patient's last 30 days: session count and mean peak angle per " +
        'exercise. Use for progress or range-of-motion questions.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
];

interface ToolExecResult {
  result: unknown;
  preview: string;
}

/** Clamp the model-supplied `days` argument to a sane look-back window. */
function daysArg(args: Record<string, unknown>, fallback: number): number {
  const d = typeof args.days === 'number' && Number.isFinite(args.days) ? args.days : fallback;
  return Math.min(Math.max(Math.floor(d), 1), 90);
}

function isoDaysAgo(days: number): string {
  return new Date(Date.now() - days * DAY_MS).toISOString();
}

async function todaysPlan(db: D1Database, patientId: string): Promise<ToolExecResult> {
  const items = await all<{
    exercise: string;
    side: string;
    sets: number;
    reps: number;
    hold_seconds: number;
    frequency_per_day: number;
  }>(
    db
      .prepare(
        `SELECT t.key AS exercise, pi.side, pi.sets, pi.reps, pi.hold_seconds, pi.frequency_per_day
         FROM plan_items pi
         JOIN plans p ON p.id = pi.plan_id
         JOIN exercise_templates t ON t.id = pi.exercise_template_id
         WHERE p.patient_id = ? AND p.status = 'active'
         ORDER BY pi.created_at`,
      )
      .bind(patientId),
  );
  return {
    result: { status: items.length > 0 ? 'active' : 'none', items },
    preview:
      items.length === 0 ? 'No active plan found' : `${items.length} exercise(s) in today's plan`,
  };
}

async function recentSessions(
  db: D1Database,
  patientId: string,
  days: number,
): Promise<ToolExecResult> {
  const rows = await all<{ started_at: string; completed: number; reps: number }>(
    db
      .prepare(
        `SELECT s.started_at, s.completed,
                (SELECT COUNT(*) FROM rep_results r WHERE r.session_id = s.id) AS reps
         FROM sessions s
         WHERE s.patient_id = ? AND s.started_at >= ?
         ORDER BY s.started_at DESC
         LIMIT 25`,
      )
      .bind(patientId, isoDaysAgo(days)),
  );
  return {
    result: {
      days,
      count: rows.length,
      sessions: rows.map((r) => ({
        date: r.started_at.slice(0, 10),
        completed: r.completed !== 0,
        reps: r.reps,
      })),
    },
    preview: `${rows.length} session(s) in the last ${days} day(s)`,
  };
}

async function painHistory(
  db: D1Database,
  patientId: string,
  days: number,
): Promise<ToolExecResult> {
  // pain_entries has no joint/body-area column — the meaningful grouping is
  // `timing` (before/after/adhoc): report the latest score per timing.
  const rows = await all<{
    timing: string;
    score: number;
    note: string | null;
    created_at: string;
  }>(
    db
      .prepare(
        `SELECT timing, score, note, created_at FROM pain_entries
         WHERE patient_id = ? AND created_at >= ?
         ORDER BY created_at DESC
         LIMIT 50`,
      )
      .bind(patientId, isoDaysAgo(days)),
  );
  const latestByTiming: Record<string, { score: number; created_at: string }> = {};
  for (const r of rows) {
    latestByTiming[r.timing] ??= { score: r.score, created_at: r.created_at };
  }
  const latestScores = Object.values(latestByTiming).map((v) => v.score);
  return {
    result: {
      days,
      latest_by_timing: latestByTiming,
      recent: rows.slice(0, 10).map((r) => ({
        timing: r.timing,
        score: r.score,
        note: r.note,
        created_at: r.created_at,
      })),
    },
    preview:
      latestScores.length === 0
        ? 'No pain entries logged'
        : `Latest pain score ${Math.max(...latestScores)}/10`,
  };
}

async function progressSummary(db: D1Database, patientId: string): Promise<ToolExecResult> {
  const fromIso = isoDaysAgo(30);
  const perExercise = await all<{
    exercise: string;
    sessions: number;
    avg_peak_angle: number | null;
  }>(
    db
      .prepare(
        `SELECT COALESCE(t.key, 'exercise') AS exercise,
                COUNT(DISTINCT s.id) AS sessions,
                AVG(r.peak_angle) AS avg_peak_angle
         FROM sessions s
         JOIN rep_results r ON r.session_id = s.id
         LEFT JOIN plan_items pi ON pi.id = s.plan_item_id
         LEFT JOIN exercise_templates t ON t.id = pi.exercise_template_id
         WHERE s.patient_id = ? AND s.started_at >= ?
         GROUP BY exercise`,
      )
      .bind(patientId, fromIso),
  );
  const total = await one<{ n: number }>(
    db
      .prepare('SELECT COUNT(*) AS n FROM sessions WHERE patient_id = ? AND started_at >= ?')
      .bind(patientId, fromIso),
  );
  return {
    result: {
      window_days: 30,
      total_sessions: total?.n ?? 0,
      per_exercise: perExercise.map((e) => ({
        exercise: e.exercise,
        sessions: e.sessions,
        avg_peak_angle: e.avg_peak_angle === null ? null : Math.round(e.avg_peak_angle * 10) / 10,
      })),
    },
    preview: `${total?.n ?? 0} session(s) in the last 30 days`,
  };
}

/** Execute one model-requested tool against D1, scoped to `patientId`.
 * Unknown names return an error object the model can read — they never throw. */
export async function executeChatTool(
  db: D1Database,
  patientId: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolExecResult> {
  switch (name) {
    case 'get_todays_plan':
      return todaysPlan(db, patientId);
    case 'get_recent_sessions':
      return recentSessions(db, patientId, daysArg(args, 7));
    case 'get_pain_history':
      return painHistory(db, patientId, daysArg(args, 14));
    case 'get_progress_summary':
      return progressSummary(db, patientId);
    default:
      return { result: { error: `unknown tool: ${name}` }, preview: 'Unknown tool' };
  }
}
