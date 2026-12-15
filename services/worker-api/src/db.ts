/** D1 row types + serialization helpers.
 *
 * Storage conventions (see migrations/0001_init.sql): UUIDs and timestamps are
 * TEXT, JSON columns are JSON-serialized TEXT, booleans are INTEGER 0/1.
 * The `*Out` mappers produce the exact JSON shapes of the FastAPI schemas.
 */

export function nowIso(): string {
  return new Date().toISOString();
}

export function uuid(): string {
  return crypto.randomUUID();
}

export function parseJson<T>(text: string | null | undefined, fallback: T): T {
  if (text == null || text === '') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export async function one<T>(stmt: D1PreparedStatement): Promise<T | null> {
  return (await stmt.first()) as T | null;
}

export async function all<T>(stmt: D1PreparedStatement): Promise<T[]> {
  const res = await stmt.all();
  return (res.results ?? []) as T[];
}

// ---------------------------------------------------------------------------
// Row types
// ---------------------------------------------------------------------------

export interface UserRow {
  id: string;
  email: string;
  phone: string | null;
  password_hash: string;
  role: string;
  preferred_language: string;
  created_at: string;
  updated_at: string;
}

export interface PatientProfileRow {
  id: string;
  user_id: string;
  surgery_type: string | null;
  surgery_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface ClinicianProfileRow {
  id: string;
  user_id: string;
  registration_number: string | null;
  specialty: string | null;
  organization: string | null;
  created_at: string;
  updated_at: string;
}

export interface CareLinkRow {
  id: string;
  patient_id: string;
  linked_user_id: string;
  relationship: string;
  role: string;
  created_at: string;
  updated_at: string;
}

export interface ExerciseTemplateRow {
  id: string;
  key: string;
  version: number;
  definition: string;
  created_at: string;
  updated_at: string;
}

export interface PlanRow {
  id: string;
  patient_id: string;
  clinician_id: string | null;
  start_date: string;
  end_date: string | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface PlanItemRow {
  id: string;
  plan_id: string;
  exercise_template_id: string;
  side: string;
  sets: number;
  reps: number;
  hold_seconds: number;
  frequency_per_day: number;
  parameter_overrides: string;
  created_at: string;
  updated_at: string;
}

export interface SessionRow {
  id: string;
  patient_id: string;
  plan_item_id: string | null;
  started_at: string;
  ended_at: string | null;
  completed: number;
  summary: string;
  app_version: string | null;
  model_variant: string | null;
  client_request_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface RepResultRow {
  id: string;
  session_id: string;
  rep_index: number;
  peak_angle: number | null;
  valid: number;
  violations: string;
  created_at: string;
  updated_at: string;
}

export interface PainEntryRow {
  id: string;
  patient_id: string;
  session_id: string | null;
  timing: string;
  score: number;
  note: string | null;
  client_request_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface AlertRow {
  id: string;
  patient_id: string;
  type: string;
  severity: string;
  payload: string;
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ConsentRow {
  id: string;
  user_id: string;
  consent_type: string;
  granted: number;
  version: string;
  timestamp: string;
}

export interface RefreshTokenRow {
  id: string;
  user_id: string;
  expires_at: string;
  revoked_at: string | null;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Output mappers — field-for-field with the Pydantic `*Out` schemas.
// ---------------------------------------------------------------------------

export function userOut(u: UserRow) {
  return {
    id: u.id,
    email: u.email,
    phone: u.phone,
    role: u.role,
    preferred_language: u.preferred_language,
    created_at: u.created_at,
  };
}

export function patientProfileOut(p: PatientProfileRow) {
  return { surgery_type: p.surgery_type, surgery_date: p.surgery_date, notes: p.notes };
}

export function clinicianProfileOut(p: ClinicianProfileRow) {
  return {
    registration_number: p.registration_number,
    specialty: p.specialty,
    organization: p.organization,
  };
}

export function patientOut(u: UserRow, profile: PatientProfileRow | null) {
  return {
    id: u.id,
    email: u.email,
    phone: u.phone,
    preferred_language: u.preferred_language,
    created_at: u.created_at,
    profile: profile ? patientProfileOut(profile) : null,
  };
}

export function careLinkOut(l: CareLinkRow) {
  return {
    id: l.id,
    patient_id: l.patient_id,
    linked_user_id: l.linked_user_id,
    relationship: l.relationship,
    role: l.role,
    created_at: l.created_at,
  };
}

export function exerciseTemplateOut(t: ExerciseTemplateRow) {
  return {
    id: t.id,
    key: t.key,
    version: t.version,
    definition: parseJson<Record<string, unknown>>(t.definition, {}),
  };
}

export function planItemOut(i: PlanItemRow) {
  return {
    id: i.id,
    plan_id: i.plan_id,
    exercise_template_id: i.exercise_template_id,
    side: i.side,
    sets: i.sets,
    reps: i.reps,
    hold_seconds: i.hold_seconds,
    frequency_per_day: i.frequency_per_day,
    parameter_overrides: parseJson<Record<string, unknown>>(i.parameter_overrides, {}),
  };
}

export function planOut(p: PlanRow, items: PlanItemRow[]) {
  return {
    id: p.id,
    patient_id: p.patient_id,
    clinician_id: p.clinician_id,
    start_date: p.start_date,
    end_date: p.end_date,
    status: p.status,
    created_at: p.created_at,
    items: items.map(planItemOut),
  };
}

export function repResultOut(r: RepResultRow) {
  return {
    id: r.id,
    rep_index: r.rep_index,
    peak_angle: r.peak_angle,
    valid: r.valid !== 0,
    violations: parseJson<unknown[]>(r.violations, []),
  };
}

export function sessionOut(s: SessionRow, reps: RepResultRow[]) {
  return {
    id: s.id,
    patient_id: s.patient_id,
    plan_item_id: s.plan_item_id,
    started_at: s.started_at,
    ended_at: s.ended_at,
    completed: s.completed !== 0,
    summary: parseJson<Record<string, unknown>>(s.summary, {}),
    app_version: s.app_version,
    model_variant: s.model_variant,
    created_at: s.created_at,
    rep_results: reps.map(repResultOut),
  };
}

export function painEntryOut(e: PainEntryRow) {
  return {
    id: e.id,
    patient_id: e.patient_id,
    session_id: e.session_id,
    timing: e.timing,
    score: e.score,
    note: e.note,
    created_at: e.created_at,
  };
}

export function alertOut(a: AlertRow) {
  return {
    id: a.id,
    patient_id: a.patient_id,
    type: a.type,
    severity: a.severity,
    payload: parseJson<Record<string, unknown>>(a.payload, {}),
    acknowledged_by: a.acknowledged_by,
    acknowledged_at: a.acknowledged_at,
    created_at: a.created_at,
  };
}

export function consentOut(c: ConsentRow) {
  return {
    id: c.id,
    consent_type: c.consent_type,
    granted: c.granted !== 0,
    version: c.version,
    timestamp: c.timestamp,
  };
}
