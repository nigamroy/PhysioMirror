/**
 * Tiny typed fetch wrapper around the PhysioMirror API.
 *
 * Response/request shapes come from the generated `api-types.ts`
 * (`pnpm api:types`); this module only adds the base URL, Bearer-token
 * injection, and error normalization — no heavy codegen runtime.
 */
import { API_BASE_URL } from './api';
import type { components } from './api-types';

export type TokenPair = components['schemas']['TokenPair'];
export type MeOut = components['schemas']['MeOut'];
export type UserOut = components['schemas']['UserOut'];
export type PlanOut = components['schemas']['PlanOut'];
export type PlanItemOut = components['schemas']['PlanItemOut'];
export type ExerciseTemplateOut = components['schemas']['ExerciseTemplateOut'];
export type SessionOut = components['schemas']['SessionOut'];
export type SessionCreate = components['schemas']['SessionCreate'];
export type RepResultIn = components['schemas']['RepResultIn'];
export type FormEventIn = components['schemas']['FormEventIn'];
export type SessionRepIn = components['schemas']['SessionRepIn'];
export type CareLinkOut = components['schemas']['CareLinkOut'];
export type ConsentOut = components['schemas']['ConsentOut'];
export type ConsentCreate = components['schemas']['ConsentCreate'];
export type PlanCreate = components['schemas']['PlanCreate'];
export type PlanItemIn = components['schemas']['PlanItemIn'];
export type PlanUpdate = components['schemas']['PlanUpdate'];
export type RegisterRequest = components['schemas']['RegisterRequest'];
export type Language = components['schemas']['Language'];
export type Side = components['schemas']['Side'];
export type UserRole = 'patient' | 'caregiver' | 'clinician' | 'admin' | 'self_user';
export type PainTiming = components['schemas']['PainTiming'];
export type SessionRecordingCreate = components['schemas']['SessionRecordingCreate'];
export type SessionRecordingOut = components['schemas']['SessionRecordingOut'];
export type AdherenceOut = components['schemas']['AdherenceOut'];
export type RomPoint = components['schemas']['RomPoint'];
export type PainPoint = components['schemas']['PainPoint'];

// --- Phase-7 contract types --------------------------------------------------
// Generated api-types.ts now covers the dosage-request schemas (POST/GET
// /api/v1/patients/{patient_id}/dosage-requests); the wrappers below only
// narrow `field_changes` to the whitelisted dose fields the form offers.

export type DosageRequestStatus = components['schemas']['DosageRequestStatus'];

/** Subset of plan-item dose fields a caregiver may ask the clinician to change. */
export interface DosageFieldChanges {
  sets?: number;
  reps?: number;
  frequency_per_day?: number;
  hold_seconds?: number;
}

export interface DosageRequestCreate
  extends Omit<components['schemas']['DosageRequestCreate'], 'field_changes'> {
  field_changes: DosageFieldChanges;
  /**
   * Contract gap: the spec'd body does not list client_request_id, but the
   * outbox stamps one on every payload for retry idempotency — declared
   * here so the queued payload type-checks; the server ignores it.
   */
  client_request_id?: string;
}

export interface DosageRequestOut
  extends Omit<components['schemas']['DosageRequestOut'], 'field_changes'> {
  field_changes: DosageFieldChanges;
}

// --- Contract-pending shapes ----------------------------------------------------
// The generated api-types.ts regen now covers `PainEntry*.location` and the
// nudge endpoints; the nudge interfaces below only narrow `kind` to the pinned
// union (the generated schema keeps it a bare string).

export type PainEntryCreate = components['schemas']['PainEntryCreate'];
export type PainEntryOut = components['schemas']['PainEntryOut'];

/** The pinned region set offered by the pain-entry UI. */
export const PAIN_LOCATIONS = [
  'left_knee',
  'right_knee',
  'left_hip',
  'right_hip',
  'left_ankle',
  'right_ankle',
  'left_shoulder',
  'right_shoulder',
  'lower_back',
  'other',
] as const;
export type PainLocation = (typeof PAIN_LOCATIONS)[number];

/** Care-team nudges: clinician → patient messages (contract-pending). */
export type NudgeKind = 'encouragement' | 'check_in' | 'form_tip';

export interface NudgeOut {
  id: string;
  body: string;
  kind: NudgeKind;
  author_name: string;
  /** ISO timestamp once read; null while unread. */
  read_at: string | null;
  created_at: string;
}

export interface NudgeCreate {
  body: string;
  kind: NudgeKind;
  client_request_id?: string | null;
}

/**
 * Patient's one-tap verdict after a session. Stored inside the free-form
 * `session.summary` JSONB — the contract deliberately has no API field.
 */
export type PerceivedDifficulty = 'too_easy' | 'just_right' | 'too_hard';

export interface SessionFilters {
  patientId?: string;
  planItemId?: string;
  completed?: boolean;
}

/** Normalized API error — `detail` is flattened to a readable string. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function detailToMessage(detail: unknown): string | null {
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    // FastAPI 422s: [{loc, msg, type}, ...]
    const parts = detail
      .map((entry) =>
        typeof entry === 'object' && entry !== null && 'msg' in entry
          ? String((entry as { msg: unknown }).msg)
          : String(entry),
      )
      .filter(Boolean);
    if (parts.length > 0) return parts.join('; ');
  }
  return null;
}

// --- Bearer token injection -------------------------------------------------
// AuthContext owns the token lifecycle and calls setAccessToken() whenever the
// pair is issued/refreshed/cleared. Kept module-level so plain functions below
// stay signature-clean.
let accessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

// --- core request -----------------------------------------------------------

interface RequestOptions {
  /** Attach the stored Bearer token (default true). */
  auth?: boolean;
}

async function request<T>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  options: RequestOptions = {},
): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.auth !== false && accessToken) {
    headers.Authorization = `Bearer ${accessToken}`;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    throw new ApiError(0, cause instanceof Error ? cause.message : 'Network request failed');
  }

  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    try {
      const payload: unknown = await response.json();
      if (typeof payload === 'object' && payload !== null && 'detail' in payload) {
        const detail = detailToMessage((payload as { detail: unknown }).detail);
        if (detail) message = detail;
      }
    } catch {
      // Non-JSON error body — keep the generic message.
    }
    throw new ApiError(response.status, message);
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

// --- auth -------------------------------------------------------------------

export function login(email: string, password: string): Promise<TokenPair> {
  return request<TokenPair>('POST', '/api/v1/auth/login', { email, password }, { auth: false });
}

export function register(input: RegisterRequest): Promise<TokenPair> {
  return request<TokenPair>('POST', '/api/v1/auth/register', input, {
    auth: false,
  });
}

export function refreshTokens(refreshToken: string): Promise<TokenPair> {
  return request<TokenPair>(
    'POST',
    '/api/v1/auth/refresh',
    { refresh_token: refreshToken },
    { auth: false },
  );
}

export function logoutRemote(refreshToken: string): Promise<void> {
  return request<void>(
    'POST',
    '/api/v1/auth/logout',
    { refresh_token: refreshToken },
    { auth: false },
  );
}

export function me(): Promise<MeOut> {
  return request<MeOut>('GET', '/api/v1/auth/me');
}

// --- plans / templates --------------------------------------------------------

/** The patient's active plan — 404 maps to `null` ("no plan yet"). */
export async function getActivePlan(patientId?: string): Promise<PlanOut | null> {
  const query = patientId ? `?patient_id=${encodeURIComponent(patientId)}` : '';
  try {
    return await request<PlanOut>('GET', `/api/v1/plans/active${query}`);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return null;
    throw error;
  }
}

export function listTemplates(): Promise<ExerciseTemplateOut[]> {
  return request<ExerciseTemplateOut[]>('GET', '/api/v1/exercise-templates');
}

/**
 * Create a plan. Clinicians author plans for their patients; self-serve
 * users may create a plan only for themselves (`patient_id == self`).
 */
export function createPlan(input: PlanCreate): Promise<PlanOut> {
  return request<PlanOut>('POST', '/api/v1/plans', input);
}

/** Update a plan (self-serve users may only update their own). */
export function updatePlan(planId: string, input: PlanUpdate): Promise<PlanOut> {
  return request<PlanOut>('PUT', `/api/v1/plans/${encodeURIComponent(planId)}`, input);
}

// --- dosage requests (linked caregiver → clinician queue) ---------------------

/** File a dose-change request on one plan item (linked caregivers only). */
export function createDosageRequest(
  patientId: string,
  input: DosageRequestCreate,
): Promise<DosageRequestOut> {
  return request<DosageRequestOut>(
    'POST',
    `/api/v1/patients/${encodeURIComponent(patientId)}/dosage-requests`,
    input,
  );
}

/** All dosage requests for a patient, newest first. */
export function listDosageRequests(patientId: string): Promise<DosageRequestOut[]> {
  return request<DosageRequestOut[]>(
    'GET',
    `/api/v1/patients/${encodeURIComponent(patientId)}/dosage-requests`,
  );
}

// --- care links (caregiver → linked patients) ---------------------------------

export function listCareLinks(): Promise<CareLinkOut[]> {
  return request<CareLinkOut[]>('GET', '/api/v1/care-links');
}

// --- sessions -----------------------------------------------------------------

export function listSessions(filters: SessionFilters = {}): Promise<SessionOut[]> {
  const params = new URLSearchParams();
  if (filters.patientId) params.set('patient_id', filters.patientId);
  if (filters.planItemId) params.set('plan_item_id', filters.planItemId);
  if (filters.completed !== undefined) {
    params.set('completed', String(filters.completed));
  }
  const query = params.toString();
  return request<SessionOut[]>('GET', `/api/v1/sessions${query ? `?${query}` : ''}`);
}

/** Upload a completed exercise session (summary + rep results). */
export function createSession(input: SessionCreate): Promise<SessionOut> {
  return request<SessionOut>('POST', '/api/v1/sessions', input);
}

/**
 * Upload one recorded landmark sequence for a synced session. `sessionId`
 * is the session's SERVER id (uuid); the body is the `RecordedSession`
 * payload verbatim. 201 created / 409 duplicate / 403 no consent row /
 * 413 over the size cap.
 */
export function uploadSessionRecording(
  sessionId: string,
  recording: SessionRecordingCreate,
): Promise<SessionRecordingOut> {
  return request<SessionRecordingOut>(
    'POST',
    `/api/v1/sessions/${encodeURIComponent(sessionId)}/recording`,
    recording,
  );
}

// --- pain entries -------------------------------------------------------------

/** Record a pain score (patients only; caregivers are read-only). */
export function createPainEntry(input: PainEntryCreate): Promise<PainEntryOut> {
  return request<PainEntryOut>('POST', '/api/v1/pain-entries', input);
}

export function listPainEntries(
  filters: { patientId?: string; timing?: PainTiming } = {},
): Promise<PainEntryOut[]> {
  const params = new URLSearchParams();
  if (filters.patientId) params.set('patient_id', filters.patientId);
  if (filters.timing) params.set('timing', filters.timing);
  const query = params.toString();
  return request<PainEntryOut[]>('GET', `/api/v1/pain-entries${query ? `?${query}` : ''}`);
}

// --- nudges (care-team messages to the patient) ----------------------------------

/** The signed-in patient's nudges, newest first (`unreadOnly` filters). */
export function listNudges(options: { unreadOnly?: boolean } = {}): Promise<NudgeOut[]> {
  const params = new URLSearchParams();
  if (options.unreadOnly) params.set('unread_only', 'true');
  const query = params.toString();
  return request<NudgeOut[]>('GET', `/api/v1/nudges${query ? `?${query}` : ''}`);
}

/** Mark one nudge as read — idempotent. */
export function markNudgeRead(nudgeId: string): Promise<NudgeOut> {
  return request<NudgeOut>('POST', `/api/v1/nudges/${encodeURIComponent(nudgeId)}/read`);
}

// --- analytics ------------------------------------------------------------------

/** Adherence for [from, to] (yyyy-mm-dd). Patients omit `patientId`. */
export function getAdherence(from: string, to: string, patientId?: string): Promise<AdherenceOut> {
  const params = new URLSearchParams({ from, to });
  if (patientId) params.set('patient_id', patientId);
  return request<AdherenceOut>('GET', `/api/v1/analytics/adherence?${params.toString()}`);
}

/** Per-session peak-angle series for one plan item. */
export function getRomTrend(planItemId: string): Promise<RomPoint[]> {
  const params = new URLSearchParams({ plan_item_id: planItemId });
  return request<RomPoint[]>('GET', `/api/v1/analytics/rom-trend?${params.toString()}`);
}

/** Chronological pain-score series. Patients omit `patientId`. */
export function getPainTrend(patientId?: string): Promise<PainPoint[]> {
  const query = patientId ? `?patient_id=${encodeURIComponent(patientId)}` : '';
  return request<PainPoint[]>('GET', `/api/v1/analytics/pain-trend${query}`);
}

// --- consents / account -------------------------------------------------------

export function createConsent(input: ConsentCreate): Promise<ConsentOut> {
  return request<ConsentOut>('POST', '/api/v1/consents', input);
}

export function exportMe(): Promise<Record<string, unknown>> {
  return request<Record<string, unknown>>('GET', '/api/v1/me/export');
}

export function deleteMe(): Promise<void> {
  return request<void>('DELETE', '/api/v1/me');
}
