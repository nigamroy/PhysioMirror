/**
 * Phase 6 session-telemetry derivations (Sanchalan P6-T1/T4/T5).
 *
 * Pure functions over `SessionTelemetryOut` + the session `summary` dict —
 * kept separate from React so the verdict line, fault grouping and label
 * prettifying are unit-testable without rendering.
 *
 * `fault_key` carries the constraint id emitted by the on-device engine
 * (e.g. `wsq_knees_forward`, `slr_knee_bend`) — see
 * packages/exercise-engine/src/exercises/*.ts. `feedback.*` i18n keys are
 * also mapped because earlier/mobile payloads may carry them. Anything
 * unknown falls back to a prettified last segment — raw snake_case ids are
 * never rendered to clinicians.
 */
import type { FaultSeverity, SessionFaultOut, SessionOut, SessionTelemetryOut } from './types';

/** Clinician-facing labels for the fault keys the engine emits today. */
const FAULT_LABELS: Record<string, string> = {
  // Constraint ids (fault_key = constraint id; exercise prefix stripped in
  // the label — the exercise column already names it).
  slr_knee_bend: 'Knee bent during lift',
  slr_rom: 'Lift height short of target',
  ske_trunk_lean: 'Leaning trunk forward',
  ske_rom: 'Extension short of target',
  hs_hip_hike: 'Hip hiking',
  hs_depth: 'Beyond safe range',
  msq_trunk_lean: 'Leaning trunk forward',
  msq_depth: 'Squat deeper than prescribed',
  gb_arch: 'Hips lifted too high',
  gb_asymmetry: 'Uneven push through feet',
  gb_rom: 'Lift short of target',
  cr_knee_bend: 'Knee bent during raise',
  cr_inversion: 'Foot not pointing straight',
  cr_rise: 'Rise short of target',
  slh_roll_forward: 'Rolled forward (hips not stacked)',
  slh_knee_bend: 'Knee bent during lift',
  slh_rom: 'Lift short of target',
  shf_pelvic_level: 'Pelvis not level',
  shf_trunk_lean: 'Leaning trunk',
  shf_height: 'Lift short of target',
  ser_elbow_drift: 'Elbow drifted from side',
  ser_rom: 'Rotation short of target',
  wsq_depth: 'Squat deeper than prescribed',
  wsq_knees_forward: 'Knees past toes',
  wsq_shift: 'Weight shifted off centre',
  wsq_rom: 'Hold depth not reached',

  // `feedback.*` i18n keys — defensive coverage; fault_key is a constraint
  // id today, but cue keys may appear in older or hand-built payloads.
  'feedback.form.keep_straight': 'Supporting joint moved',
  'feedback.form.tracking_lost': 'Tracking lost',
  'feedback.form.rep_incomplete': 'Rep short of target',
  'feedback.form.elbow_tucked': 'Elbow not tucked',
  'feedback.form.keep_foot_straight': 'Foot not pointing straight',
  'feedback.form.knees_past_toes': 'Knees past toes',
  'feedback.form.level_pelvis': 'Pelvis not level',
  'feedback.form.lower_hips': 'Hips lifted too high',
  'feedback.form.push_evenly': 'Uneven push through feet',
  'feedback.form.stack_hips': 'Hips not stacked',
  'feedback.form.stay_centered': 'Weight shifted off centre',
  'feedback.form.stay_upright': 'Leaning forward',
  'feedback.safety.angle_below_min': 'Moved beyond safe range',
  'feedback.safety.angle_above_max': 'Moved beyond safe range',
  'feedback.safety.speed_exceeded': 'Moved too fast',
};

/** True for keys that describe tracking loss rather than patient form —
 * excluded from "form fault" counts and surfaced as tracking quality. */
export function isTrackingKey(key: string): boolean {
  return key.includes('tracking');
}

/**
 * Human-readable fault label. Known keys map to clinician copy; unknown
 * keys are prettified (`wsq_new_thing` / `feedback.form.new_thing` →
 * "New thing") — never raw snake_case.
 */
export function faultLabel(key: string): string {
  const known = FAULT_LABELS[key];
  if (known) return known;
  const last = key.split('.').pop() ?? key;
  const pretty = last.split(/[_-]+/).filter(Boolean).join(' ');
  if (!pretty) return key;
  return pretty.charAt(0).toUpperCase() + pretty.slice(1);
}

const SEVERITY_RANK: Record<FaultSeverity, number> = { critical: 2, warning: 1, info: 0 };

export function worstFaultSeverity(severities: readonly FaultSeverity[]): FaultSeverity {
  let worst: FaultSeverity = 'info';
  for (const s of severities) if (SEVERITY_RANK[s] > SEVERITY_RANK[worst]) worst = s;
  return worst;
}

export interface FaultGroup {
  fault_key: string;
  label: string;
  count: number;
  severity: FaultSeverity;
  /** Sorted, de-duplicated rep indices the fault touched. */
  repIndexes: number[];
  joints: string[];
}

/**
 * Group fault events by `fault_key` — worst severity wins, sorted by count
 * desc then severity desc. Tracking episodes are excluded (they are shown
 * separately as tracking quality).
 */
export function groupFaults(faults: readonly SessionFaultOut[]): FaultGroup[] {
  const groups = new Map<string, FaultGroup>();
  for (const fault of faults) {
    if (isTrackingKey(fault.fault_key)) continue;
    const existing = groups.get(fault.fault_key);
    if (existing === undefined) {
      groups.set(fault.fault_key, {
        fault_key: fault.fault_key,
        label: faultLabel(fault.fault_key),
        count: 1,
        severity: fault.severity,
        repIndexes: fault.rep_index !== null ? [fault.rep_index] : [],
        joints: fault.joint_or_landmark !== null ? [fault.joint_or_landmark] : [],
      });
      continue;
    }
    existing.count += 1;
    if (SEVERITY_RANK[fault.severity] > SEVERITY_RANK[existing.severity]) {
      existing.severity = fault.severity;
    }
    if (fault.rep_index !== null && !existing.repIndexes.includes(fault.rep_index)) {
      existing.repIndexes.push(fault.rep_index);
      existing.repIndexes.sort((a, b) => a - b);
    }
    if (fault.joint_or_landmark !== null && !existing.joints.includes(fault.joint_or_landmark)) {
      existing.joints.push(fault.joint_or_landmark);
    }
  }
  return [...groups.values()].sort(
    (a, b) => b.count - a.count || SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity],
  );
}

/* --- tracking quality (P6-T5) ---------------------------------------------
 * Phase 5 adds `session.tracking_quality` / summary keys server-side; until
 * then the dashboard reads whatever exists: summary keys when present, and
 * tracking_* fault events as an episode count. */

export interface TrackingQuality {
  /** Tracking-lost episodes (from telemetry faults or summary counts). */
  episodes: number | null;
  /** % of session time with no usable pose, when the summary carries it. */
  dropoutPct: number | null;
}

function summaryNumber(summary: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = summary[key];
    if (typeof value === 'number' && Number.isFinite(value)) return value;
  }
  return null;
}

export function trackingQuality(
  session: SessionOut,
  telemetry: SessionTelemetryOut | null,
): TrackingQuality {
  const summary = session.summary ?? {};
  const episodes =
    summaryNumber(summary, [
      'trackingLostCount',
      'tracking_lost_count',
      'trackingEpisodes',
      'tracking_episodes',
    ]) ?? (telemetry ? telemetry.faults.filter((f) => isTrackingKey(f.fault_key)).length : null);
  const dropoutPct = summaryNumber(summary, [
    'trackingDropoutPct',
    'tracking_dropout_pct',
    'dropoutPct',
  ]);
  return { episodes, dropoutPct };
}

/* --- verdict line (P6-T1/T4) ---------------------------------------------- */

export type VerdictTone = 'good' | 'attention' | 'concern';

export interface SessionVerdict {
  tone: VerdictTone;
  /** Verbatim verdict line, e.g. "12/14 reps counted · 2 form faults". */
  line: string;
  /** Counted reps / total scored reps, when telemetry or summary has them. */
  countedReps: number | null;
  totalReps: number | null;
  /** Non-tracking fault event count. */
  faultCount: number;
  criticalCount: number;
  uncountedReps: number;
  /** Most frequent non-tracking fault label, when any. */
  dominantFault: string | null;
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

/**
 * Deterministic verdict for one session — NOT AI-generated. Prefers
 * `rep_scores` telemetry, falls back to the session summary / rep_results
 * for pre-telemetry sessions. Returns null only when the session carries
 * no rep data and no faults at all (nothing to judge).
 */
export function computeVerdict(
  session: SessionOut,
  telemetry: SessionTelemetryOut | null,
): SessionVerdict | null {
  const repScores = telemetry?.rep_scores ?? [];
  const faults = (telemetry?.faults ?? []).filter((f) => !isTrackingKey(f.fault_key));
  const faultCount = faults.length;
  const criticalCount = faults.filter((f) => f.severity === 'critical').length;

  let counted: number | null = null;
  let total: number | null = null;
  let uncounted = 0;
  if (repScores.length > 0) {
    total = repScores.length;
    counted = repScores.filter((r) => r.counted).length;
    uncounted = total - counted;
  } else {
    // Pre-telemetry fallback: summary counts, then rep_results validity.
    const completed = session.summary?.completedReps;
    const target = session.summary?.targetReps;
    if (typeof completed === 'number' && Number.isFinite(completed)) {
      counted = completed;
      total = typeof target === 'number' && Number.isFinite(target) ? target : null;
    }
    if (session.rep_results.length > 0) {
      uncounted = session.rep_results.filter((r) => !r.valid).length;
      counted ??= session.rep_results.length - uncounted;
      total ??= session.rep_results.length;
    }
  }

  // Pre-telemetry sessions carry violation counts only in the summary —
  // use them when telemetry has no fault rows (fetch failed or empty).
  let effectiveFaultCount = faultCount;
  if (faultCount === 0 && session.summary !== null) {
    const counts = session.summary.formViolationCounts;
    if (counts !== null && typeof counts === 'object' && !Array.isArray(counts)) {
      effectiveFaultCount = Object.values(counts as Record<string, unknown>).reduce<number>(
        (sum, v) => sum + (typeof v === 'number' && Number.isFinite(v) ? v : 0),
        0,
      );
    }
  }

  const groups = groupFaults(faults);
  const dominantFault = groups.length > 0 ? groups[0].label : null;

  if (counted === null && total === null && effectiveFaultCount === 0) return null;

  const parts: string[] = [];
  if (counted !== null) {
    parts.push(total !== null ? `${counted}/${total} reps counted` : plural(counted, 'rep'));
  }
  if (effectiveFaultCount > 0) parts.push(plural(effectiveFaultCount, 'form fault'));
  if (uncounted > 0) parts.push(`${plural(uncounted, 'rep')} not counted`);
  if (dominantFault !== null) parts.push(`mostly: ${dominantFault.toLowerCase()}`);

  const tone: VerdictTone =
    criticalCount > 0 || (total !== null && total > 0 && uncounted / total > 0.5)
      ? 'concern'
      : effectiveFaultCount > 0 || uncounted > 0
        ? 'attention'
        : 'good';

  return {
    tone,
    line: parts.join(' · '),
    countedReps: counted,
    totalReps: total,
    faultCount: effectiveFaultCount,
    criticalCount,
    uncountedReps: uncounted,
    dominantFault,
  };
}

/** Bar colour for a rep quality score (0–100): emerald ≥80, amber ≥50. */
export function qualityTone(score: number): 'good' | 'ok' | 'poor' {
  if (score >= 80) return 'good';
  if (score >= 50) return 'ok';
  return 'poor';
}
