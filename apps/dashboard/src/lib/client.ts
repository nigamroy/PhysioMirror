/**
 * Typed fetch wrapper for the PhysioMirror API.
 *
 * Every method takes the caller's access token explicitly so the module
 * stays usable in tests and outside React. Errors surface as `ApiError`
 * carrying the HTTP status and the FastAPI `detail` message.
 */
import { API_BASE_URL } from './api';
import type {
  AdherenceOut,
  AlertOut,
  ApplyProtocolIn,
  ClinicianDigestOut,
  DosageRequestOut,
  DosageRequestStatus,
  DosageResolveAction,
  ExerciseTemplateOut,
  FaultTrendsOut,
  MeOut,
  NudgeIn,
  PainPoint,
  PatientOut,
  PlanChangeOut,
  PlanCreate,
  PlanOut,
  PlanUpdate,
  ProtocolTemplateOut,
  RomPoint,
  SessionNoteIn,
  SessionNoteOut,
  SessionOut,
  SessionRecordingOut,
  SessionTelemetryOut,
  TokenPair,
} from './types';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  token?: string | null;
  body?: unknown;
  query?: Record<string, string | number | boolean | undefined>;
}

/** FastAPI returns `detail` as a string (HTTPException) or a list of
 * validation-error objects (422). Normalise both to a readable string. */
function extractDetail(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null;
  const detail = (payload as { detail?: unknown }).detail;
  if (typeof detail === 'string') return detail;
  if (Array.isArray(detail)) {
    return detail
      .map((entry) =>
        entry !== null && typeof entry === 'object' && 'msg' in entry
          ? String((entry as { msg: unknown }).msg)
          : String(entry),
      )
      .join('; ');
  }
  return null;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const url = new URL(`${API_BASE_URL}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.token) headers['Authorization'] = `Bearer ${options.token}`;

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
  } catch {
    throw new ApiError(0, `Cannot reach the API at ${API_BASE_URL}`);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  let payload: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const detail = extractDetail(payload) ?? `Request failed (${response.status})`;
    throw new ApiError(response.status, detail);
  }
  return payload as T;
}

const V1 = '/api/v1';

export const api = {
  // -- auth ---------------------------------------------------------------
  login(email: string, password: string): Promise<TokenPair> {
    return request<TokenPair>(`${V1}/auth/login`, {
      method: 'POST',
      body: { email, password },
    });
  },
  refresh(refreshToken: string): Promise<TokenPair> {
    return request<TokenPair>(`${V1}/auth/refresh`, {
      method: 'POST',
      body: { refresh_token: refreshToken },
    });
  },
  logout(refreshToken: string): Promise<void> {
    return request<void>(`${V1}/auth/logout`, {
      method: 'POST',
      body: { refresh_token: refreshToken },
    });
  },
  me(token: string): Promise<MeOut> {
    return request<MeOut>(`${V1}/auth/me`, { token });
  },

  // -- patients -----------------------------------------------------------
  listPatients(token: string): Promise<PatientOut[]> {
    return request<PatientOut[]>(`${V1}/patients`, { token });
  },
  getPatient(token: string, patientId: string): Promise<PatientOut> {
    return request<PatientOut>(`${V1}/patients/${patientId}`, { token });
  },

  /**
   * Send the patient a nudge (encouragement / check-in / form tip) — 201.
   * Linked clinician or admin only; 403 otherwise.
   */
  sendNudge(token: string, patientId: string, body: NudgeIn): Promise<void> {
    return request<void>(`${V1}/patients/${patientId}/nudges`, {
      method: 'POST',
      token,
      body,
    });
  },

  // -- exercise templates -------------------------------------------------
  listExerciseTemplates(token: string): Promise<ExerciseTemplateOut[]> {
    return request<ExerciseTemplateOut[]>(`${V1}/exercise-templates`, { token });
  },

  // -- plans ----------------------------------------------------------------
  listPlans(token: string, patientId: string): Promise<PlanOut[]> {
    return request<PlanOut[]>(`${V1}/plans`, {
      token,
      query: { patient_id: patientId },
    });
  },
  /** Returns `null` when the patient has no active plan (API answers 404). */
  async getActivePlan(token: string, patientId: string): Promise<PlanOut | null> {
    try {
      return await request<PlanOut>(`${V1}/plans/active`, {
        token,
        query: { patient_id: patientId },
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  createPlan(token: string, body: PlanCreate): Promise<PlanOut> {
    return request<PlanOut>(`${V1}/plans`, { method: 'POST', token, body });
  },
  updatePlan(token: string, planId: string, body: PlanUpdate): Promise<PlanOut> {
    return request<PlanOut>(`${V1}/plans/${planId}`, {
      method: 'PUT',
      token,
      body,
    });
  },

  // -- sessions -------------------------------------------------------------
  listSessions(
    token: string,
    options: { patientId: string; from?: string; to?: string },
  ): Promise<SessionOut[]> {
    return request<SessionOut[]>(`${V1}/sessions`, {
      token,
      query: { patient_id: options.patientId, from: options.from, to: options.to },
    });
  },
  getSession(token: string, sessionId: string): Promise<SessionOut> {
    return request<SessionOut>(`${V1}/sessions/${sessionId}`, { token });
  },
  /**
   * Phase 6 telemetry: form faults + per-rep quality scores. Older sessions
   * have none — callers degrade on empty lists / errors.
   */
  getSessionTelemetry(token: string, sessionId: string): Promise<SessionTelemetryOut> {
    return request<SessionTelemetryOut>(`${V1}/sessions/${sessionId}/telemetry`, { token });
  },
  /**
   * Consented landmark-sequence recording (stick-figure replay). 404 when
   * the session has no recording — use {@linkcode ApiError.status}.
   */
  getSessionRecording(token: string, sessionId: string): Promise<SessionRecordingOut> {
    return request<SessionRecordingOut>(`${V1}/sessions/${sessionId}/recording`, { token });
  },
  /**
   * Clinical notes on a session, oldest→newest. Clinician/admin/patient
   * read; caregivers get 403. 404 while the endpoint is undeployed.
   */
  listSessionNotes(token: string, sessionId: string): Promise<SessionNoteOut[]> {
    return request<SessionNoteOut[]>(`${V1}/sessions/${sessionId}/notes`, { token });
  },
  /** Add a note to a session; `client_request_id` dedupes retries. */
  createSessionNote(
    token: string,
    sessionId: string,
    body: SessionNoteIn,
  ): Promise<SessionNoteOut> {
    return request<SessionNoteOut>(`${V1}/sessions/${sessionId}/notes`, {
      method: 'POST',
      token,
      body,
    });
  },
  /** Delete a note — the author or an admin. */
  deleteSessionNote(token: string, noteId: string): Promise<void> {
    return request<void>(`${V1}/notes/${noteId}`, { method: 'DELETE', token });
  },
  /** Ranked fault occurrences for a patient over the trailing `days`. */
  getFaultTrends(token: string, patientId: string, days = 30): Promise<FaultTrendsOut> {
    return request<FaultTrendsOut>(`${V1}/patients/${patientId}/fault-trends`, {
      token,
      query: { days },
    });
  },
  /** Append-only audit log of plan mutations, newest first. */
  getPlanChanges(token: string, planId: string): Promise<PlanChangeOut[]> {
    return request<PlanChangeOut[]>(`${V1}/plans/${planId}/changes`, { token });
  },

  // -- protocol templates ---------------------------------------------------
  /** Clinician-curated protocol templates (clinician/admin only — 403 for
   * other roles; 404 while the endpoint is undeployed). */
  listProtocolTemplates(token: string): Promise<ProtocolTemplateOut[]> {
    return request<ProtocolTemplateOut[]>(`${V1}/protocol-templates`, { token });
  },
  /**
   * Replace a plan's items with a protocol's week-by-week schedule.
   * `client_request_id` dedupes retries; 422 when the protocol references
   * exercise template keys this deployment doesn't know.
   */
  applyProtocol(token: string, planId: string, body: ApplyProtocolIn): Promise<PlanOut> {
    return request<PlanOut>(`${V1}/plans/${planId}/apply-protocol`, {
      method: 'POST',
      token,
      body,
    });
  },

  // -- Phase 7: clinician digest + dosage requests ---------------------------
  /** Batched per-patient overview for the clinician digest page. */
  getClinicianDigest(token: string): Promise<ClinicianDigestOut> {
    return request<ClinicianDigestOut>(`${V1}/clinician/digest`, { token });
  },
  /** Dosage-change requests across linked patients (the clinician queue). */
  listDosageRequests(
    token: string,
    options: { status?: DosageRequestStatus } = {},
  ): Promise<DosageRequestOut[]> {
    return request<DosageRequestOut[]>(`${V1}/dosage-requests`, {
      token,
      query: { status: options.status },
    });
  },
  /** Newest-first dosage-request history for one patient. */
  listPatientDosageRequests(token: string, patientId: string): Promise<DosageRequestOut[]> {
    return request<DosageRequestOut[]>(`${V1}/patients/${patientId}/dosage-requests`, {
      token,
    });
  },
  /**
   * One-tap approve/reject. 409 means another clinician (or an earlier
   * click) already resolved it — callers should refresh the queue.
   */
  resolveDosageRequest(
    token: string,
    requestId: string,
    action: DosageResolveAction,
    note?: string,
  ): Promise<DosageRequestOut> {
    return request<DosageRequestOut>(`${V1}/dosage-requests/${requestId}/resolve`, {
      method: 'POST',
      token,
      body: { action, note },
    });
  },

  // -- alerts ---------------------------------------------------------------
  /**
   * Without `patientId`, the API returns alerts across every patient linked
   * to the clinician — this is the "global" feed used by the /alerts page.
   */
  listAlerts(
    token: string,
    options: {
      patientId?: string;
      unacknowledgedOnly?: boolean;
      from?: string;
      to?: string;
    } = {},
  ): Promise<AlertOut[]> {
    return request<AlertOut[]>(`${V1}/alerts`, {
      token,
      query: {
        patient_id: options.patientId,
        unacknowledged_only: options.unacknowledgedOnly,
        from: options.from,
        to: options.to,
      },
    });
  },
  acknowledgeAlert(token: string, alertId: string): Promise<AlertOut> {
    return request<AlertOut>(`${V1}/alerts/${alertId}/acknowledge`, {
      method: 'POST',
      token,
    });
  },

  // -- analytics --------------------------------------------------------------
  adherence(token: string, patientId: string, from: string, to: string): Promise<AdherenceOut> {
    return request<AdherenceOut>(`${V1}/analytics/adherence`, {
      token,
      query: { patient_id: patientId, from, to },
    });
  },
  romTrend(token: string, planItemId: string): Promise<RomPoint[]> {
    return request<RomPoint[]>(`${V1}/analytics/rom-trend`, {
      token,
      query: { plan_item_id: planItemId },
    });
  },
  painTrend(token: string, patientId: string): Promise<PainPoint[]> {
    return request<PainPoint[]>(`${V1}/analytics/pain-trend`, {
      token,
      query: { patient_id: patientId },
    });
  },

  // -- ai ---------------------------------------------------------------------
  // The clinician-brief endpoint streams SSE — use `streamClinicianBrief`
  // from '@/lib/ai' instead of this JSON request helper.
};
