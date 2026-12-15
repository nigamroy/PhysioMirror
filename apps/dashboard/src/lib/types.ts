/**
 * Convenience aliases for the schemas generated into `api-types.ts`.
 * Regenerate with `pnpm api:types` whenever the FastAPI schema changes.
 */
import type { components } from './api-types';

export type TokenPair = components['schemas']['TokenPair'];
export type MeOut = components['schemas']['MeOut'];
export type UserOut = components['schemas']['UserOut'];
export type PatientOut = components['schemas']['PatientOut'];
export type PatientProfileOut = components['schemas']['PatientProfileOut'];
export type ExerciseTemplateOut = components['schemas']['ExerciseTemplateOut'];
export type PlanOut = components['schemas']['PlanOut'];
export type PlanItemOut = components['schemas']['PlanItemOut'];
export type PlanCreate = components['schemas']['PlanCreate'];
export type PlanUpdate = components['schemas']['PlanUpdate'];
export type PlanItemIn = components['schemas']['PlanItemIn'];
export type SessionOut = components['schemas']['SessionOut'];
export type RepResultOut = components['schemas']['RepResultOut'];
export type AlertOut = components['schemas']['AlertOut'];
export type AdherenceOut = components['schemas']['AdherenceOut'];
export type RomPoint = components['schemas']['RomPoint'];
// `PainEntryOut` gained `location` (pain body location) server-side; the
// generated schema lags. Intersect it here — marked for the next
// `pnpm api:types` regen.
export type PainPoint = components['schemas']['PainPoint'] & {
  location?: string | null;
};

/**
 * Response contract of `POST /api/v1/ai/clinician-brief`.
 * Hand-maintained — the AI endpoint is being added to the OpenAPI schema
 * in parallel; regenerate `api-types.ts` and move this to a generated
 * schema alias once it lands.
 */
export interface ClinicianBriefOut {
  brief: string;
  generated_at: string;
  model: string;
}

/* ---------------------------------------------------------------------------
 * Phase 6 telemetry read contracts — hand-maintained. These endpoints are
 * being added to the FastAPI schema in parallel (session telemetry,
 * fault trends, plan changes, session recordings); regenerate `api-types.ts`
 * and replace these once the schemas land.
 * ------------------------------------------------------------------------ */

export type FaultSeverity = 'info' | 'warning' | 'critical';

/** One row of `GET /api/v1/sessions/{id}/telemetry` → `faults[]`
 * (a `form_event` row — a closed constraint-fault episode). */
export interface SessionFaultOut {
  id: string;
  exercise_id: string;
  fault_key: string;
  severity: FaultSeverity;
  joint_or_landmark: string | null;
  rep_index: number | null;
  occurred_at_ms: number;
  created_at: string;
}

/** One row of `GET /api/v1/sessions/{id}/telemetry` → `rep_scores[]`
 * (a `session_rep` row — on-device per-rep quality score, 0–100). */
export interface SessionRepScoreOut {
  rep_index: number;
  counted: boolean;
  quality_score: number;
  fault_codes: string[];
}

export interface SessionTelemetryOut {
  faults: SessionFaultOut[];
  rep_scores: SessionRepScoreOut[];
}

/** One row of `GET /api/v1/patients/{id}/fault-trends?days=N` → `items[]`. */
export interface FaultTrendItem {
  exercise_id: string;
  fault_key: string;
  severity: FaultSeverity;
  count: number;
  sessions_affected: number;
  last_occurred_at: string;
}

export interface FaultTrendsOut {
  items: FaultTrendItem[];
}

/** One row of `GET /api/v1/plans/{id}/changes` (append-only audit log,
 * newest first). */
export interface PlanChangeOut {
  id: string;
  actor_id: string | null;
  actor_role: string;
  change_type: string;
  payload: Record<string, unknown>;
  created_at: string;
}

/** A recorded landmark (device recording format — normalized coords). */
export interface RecordingLandmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/** One frame of a session recording payload (camelCase — the device
 * recording/fixture format, see apps/mobile sessionRecorder.ts). */
export interface RecordingFrame {
  timestampMs: number;
  landmarks: RecordingLandmark[];
  /** Pixel size of the image the landmarks were normalized against. */
  imageSize?: { width: number; height: number };
}

/** `payload` of a session recording — the landmark-fixture shape with
 * `scenario: 'recorded'`. */
export interface RecordingPayload {
  exerciseId: string;
  scenario: 'recorded';
  fps: number;
  expected: Record<string, unknown>;
  frames: RecordingFrame[];
}

/** `GET /api/v1/sessions/{id}/recording` — 404 when none exists. */
export interface SessionRecordingOut {
  id: string;
  session_id: string;
  patient_id: string;
  exercise_id: string;
  frame_count: number;
  fps: number;
  truncated: boolean;
  uploadable_at_submit: boolean;
  /** Frame-index ranges per rep. Stored rows use `{repIndex, startIndex,
   * endIndex}` (RepRangeIn aliases); `startFrame`/`endFrame` variants are
   * tolerated by the replay code. */
  rep_ranges: unknown[];
  payload: RecordingPayload;
  created_at: string;
}

/* ---------------------------------------------------------------------------
 * Phase 7 clinician-digest + dosage-request contracts — hand-maintained.
 * These endpoints are being added to the FastAPI schema in parallel
 * (Sanchalan P7); regenerate `api-types.ts` and replace these once the
 * schemas land.
 * ------------------------------------------------------------------------ */

export type DosageRequestStatus = 'pending' | 'approved' | 'rejected';

/** The plan-item fields a caregiver/patient may ask the clinician to change.
 * Every key is optional — only the requested fields are present. */
export interface DosageRequestFieldChanges {
  sets?: number;
  reps?: number;
  frequency_per_day?: number;
  hold_seconds?: number;
  parameter_overrides?: Record<string, number>;
}

/** One row of `GET /api/v1/dosage-requests` /
 * `GET /api/v1/patients/{id}/dosage-requests`. */
export interface DosageRequestOut {
  id: string;
  patient_id: string;
  plan_item_id: string;
  /** User id of the requester (caregiver or patient); null when unknown. */
  requested_by: string | null;
  field_changes: DosageRequestFieldChanges;
  note: string | null;
  status: DosageRequestStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  created_at: string;
}

export type DosageResolveAction = 'approve' | 'reject';

/** One row of `GET /api/v1/clinician/digest` → `patients[]`. */
export interface ClinicianDigestPatient {
  patient_id: string;
  /** Display name when the backend has one; the dashboard falls back to the
   * patient-list email. */
  name?: string | null;
  sessions_last_7d: number;
  /** Mean rep quality 0–100 over the trailing 7 days; null = no scored
   * sessions in the window. */
  mean_quality_last_7d: number | null;
  pending_dosage_requests: number;
  open_alerts: number;
  last_session_at: string | null;
}

/** `GET /api/v1/clinician/digest` — the batched morning overview. */
export interface ClinicianDigestOut {
  patients: ClinicianDigestPatient[];
}

/* ---------------------------------------------------------------------------
 * Protocol-template contracts — hand-maintained. The `/protocol-templates`
 * and `/plans/{id}/apply-protocol` endpoints are being added to the FastAPI
 * schema in parallel; regenerate `api-types.ts` and replace these once the
 * schemas land.
 * ------------------------------------------------------------------------ */

/** One exercise prescription inside a protocol week — keyed by exercise
 * template *key* (not id), so the same protocol works across environments. */
export interface ProtocolWeekItem {
  exercise_template_key: string;
  sets: number;
  reps: number;
  hold_seconds: number;
  frequency_per_day: number;
}

export interface ProtocolWeek {
  week: number;
  items: ProtocolWeekItem[];
}

/** One row of `GET /api/v1/protocol-templates` (clinician/admin only).
 * `clinician_reviewed: false` marks a research-prototype protocol whose
 * values no clinician has signed off on — the UI must badge it, never
 * present it as clinical advice. */
export interface ProtocolTemplateOut {
  id: string;
  key: string;
  indication: string;
  name: string;
  weeks: ProtocolWeek[];
  clinician_reviewed: boolean;
}

/** Body of `POST /api/v1/plans/{plan_id}/apply-protocol`. */
export interface ApplyProtocolIn {
  protocol_template_id: string;
  /** ISO date; the server falls back to the plan's own start date. */
  start_date?: string;
  client_request_id?: string;
}

/* ---------------------------------------------------------------------------
 * Session-note + patient-nudge contracts — hand-maintained. The
 * `/sessions/{id}/notes`, `/notes/{id}` and `/patients/{id}/nudges`
 * endpoints are being added to the FastAPI schema in parallel; regenerate
 * `api-types.ts` and replace these once the schemas land.
 * ------------------------------------------------------------------------ */

/** One row of `GET /api/v1/sessions/{id}/notes` (also the POST response). */
export interface SessionNoteOut {
  id: string;
  session_id: string;
  author_id: string;
  author_name: string;
  body: string;
  created_at: string;
}

/** Body of `POST /api/v1/sessions/{id}/notes`. */
export interface SessionNoteIn {
  body: string;
  client_request_id?: string;
}

export type NudgeKind = 'encouragement' | 'check_in' | 'form_tip';

/** Body of `POST /api/v1/patients/{patient_id}/nudges` (201 on success). */
export interface NudgeIn {
  body: string;
  kind: NudgeKind;
  client_request_id?: string;
}

export type Side = components['schemas']['Side'];
export type PlanStatus = components['schemas']['PlanStatus'];
export type AlertType = components['schemas']['AlertType'];
export type AlertSeverity = components['schemas']['AlertSeverity'];
export type PainTiming = components['schemas']['PainTiming'];
