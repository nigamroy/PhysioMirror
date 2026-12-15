"""Pydantic v2 request/response schemas for every endpoint.

Organized by domain, mirroring the routers under ``app/api/routes/``.
"""

import json
import uuid
from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.models import (
    AlertSeverity,
    AlertType,
    CareLinkRole,
    DosageRequestStatus,
    Language,
    PainTiming,
    PlanStatus,
    Side,
)

# ---------------------------------------------------------------------------
# Auth / users
# ---------------------------------------------------------------------------


class RegisterRequest(BaseModel):
    """Self-registration. ``patient``, ``caregiver`` and ``self_user``
    (Phase 7, D6 self-serve wellness) may self-register; clinician/admin
    accounts are provisioned by seeding/admin tooling."""

    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=8, max_length=128)
    phone: str | None = Field(default=None, max_length=32)
    role: Literal["patient", "caregiver", "self_user"] = "patient"
    preferred_language: Language = Language.EN

    @field_validator("email")
    @classmethod
    def _email_shape(cls, value: str) -> str:
        if "@" not in value or value.startswith("@") or value.endswith("@"):
            raise ValueError("invalid email address")
        return value.lower()


class LoginRequest(BaseModel):
    email: str
    password: str


class TokenPair(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"


class RefreshRequest(BaseModel):
    refresh_token: str


class LogoutRequest(BaseModel):
    refresh_token: str


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str
    phone: str | None
    role: str
    preferred_language: Language
    created_at: datetime


class PatientProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    surgery_type: str | None
    surgery_date: date | None
    notes: str | None


class ClinicianProfileOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    registration_number: str | None
    specialty: str | None
    organization: str | None


class MeOut(BaseModel):
    user: UserOut
    patient_profile: PatientProfileOut | None = None
    clinician_profile: ClinicianProfileOut | None = None


# ---------------------------------------------------------------------------
# Patients
# ---------------------------------------------------------------------------


class PatientProfilePatch(BaseModel):
    surgery_type: str | None = Field(default=None, max_length=255)
    surgery_date: date | None = None
    notes: str | None = None


class PatientOut(BaseModel):
    id: uuid.UUID
    email: str
    phone: str | None
    preferred_language: Language
    created_at: datetime
    profile: PatientProfileOut | None


class FaultTrendItem(BaseModel):
    """One aggregated form-fault group for the fault-trends endpoint."""

    exercise_id: str
    fault_key: str
    severity: AlertSeverity
    count: int
    sessions_affected: int
    last_occurred_at: datetime


class FaultTrendsOut(BaseModel):
    items: list[FaultTrendItem]


# ---------------------------------------------------------------------------
# Care links
# ---------------------------------------------------------------------------


class CareLinkCreate(BaseModel):
    patient_id: uuid.UUID
    linked_user_email: str
    relationship: str = Field(min_length=1, max_length=64)
    role: CareLinkRole
    # None → derived from ``role`` (see CARE_LINK_DEFAULT_PERMISSIONS).
    permissions: list[Annotated[str, StringConstraints(min_length=1, max_length=64)]] | None = (
        Field(default=None, max_length=16)
    )
    # Optional link expiry — after this the link denies access (and can be
    # re-granted by re-POSTing).
    expires_at: datetime | None = None


class CareLinkOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    linked_user_id: uuid.UUID
    relationship: str
    role: CareLinkRole
    permissions: list[str]
    granted_by: uuid.UUID | None
    expires_at: datetime | None
    revoked_at: datetime | None
    created_at: datetime


# ---------------------------------------------------------------------------
# Exercise templates
# ---------------------------------------------------------------------------


class ExerciseTemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    version: int
    definition: dict[str, Any]
    clinical_only: bool


# ---------------------------------------------------------------------------
# Protocol templates (Phase 8 — multi-week exercise protocols)
# ---------------------------------------------------------------------------


class ProtocolWeekItem(BaseModel):
    """One prescribed exercise inside a protocol week. ``exercise_template_key``
    resolves against ``exercise_templates.key`` at apply time."""

    exercise_template_key: str = Field(min_length=1, max_length=64)
    sets: int = Field(ge=1, le=50)
    reps: int = Field(ge=1, le=200)
    hold_seconds: float = Field(default=0, ge=0, le=600)
    frequency_per_day: int = Field(default=1, ge=1, le=20)


class ProtocolWeek(BaseModel):
    week: int = Field(ge=1)
    items: list[ProtocolWeekItem] = Field(min_length=1)


class ProtocolTemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    key: str
    indication: str
    name: str
    weeks: list[ProtocolWeek]
    clinician_reviewed: bool
    created_at: datetime


class ApplyProtocolIn(BaseModel):
    """Body for ``POST /plans/{plan_id}/apply-protocol``.

    ``protocol_template_id`` accepts the template's UUID or its stable
    ``key`` (e.g. ``tka_standard``). ``client_request_id`` dedupes retries —
    a repeat returns the already-applied plan."""

    protocol_template_id: str = Field(min_length=1, max_length=64)
    start_date: date | None = None
    client_request_id: str | None = Field(default=None, max_length=64)


# ---------------------------------------------------------------------------
# Plans
# ---------------------------------------------------------------------------


class PlanItemIn(BaseModel):
    exercise_template_id: uuid.UUID
    side: Side = Side.BOTH
    sets: int = Field(ge=1, le=50)
    reps: int = Field(ge=1, le=200)
    hold_seconds: float = Field(default=0, ge=0, le=600)
    frequency_per_day: int = Field(default=1, ge=1, le=20)
    parameter_overrides: dict[str, Any] = Field(default_factory=dict)


class PlanItemOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    plan_id: uuid.UUID
    exercise_template_id: uuid.UUID
    side: Side
    sets: int
    reps: int
    hold_seconds: float
    frequency_per_day: int
    parameter_overrides: dict[str, Any]


class PlanCreate(BaseModel):
    patient_id: uuid.UUID
    start_date: date
    end_date: date | None = None
    status: PlanStatus = PlanStatus.DRAFT
    items: list[PlanItemIn] = Field(min_length=1)


class PlanUpdate(BaseModel):
    start_date: date | None = None
    end_date: date | None = None
    status: PlanStatus | None = None
    items: list[PlanItemIn] | None = Field(default=None, min_length=1)


class PlanOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    clinician_id: uuid.UUID | None
    start_date: date
    end_date: date | None
    status: PlanStatus
    created_at: datetime
    items: list[PlanItemOut] = []


class PlanChangeOut(BaseModel):
    """One ``plan_change`` audit row — written by the plan create/update
    endpoints, readable by the plan's patient + linked users."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_id: uuid.UUID | None
    actor_role: str
    change_type: str
    payload: dict[str, Any]
    created_at: datetime


# ---------------------------------------------------------------------------
# Dosage requests (Phase 7, plan D4 — caregiver asks, clinician resolves)
# ---------------------------------------------------------------------------

# Plan-item fields a caregiver may request changes to — a strict subset of
# ``plan_items`` columns; anything else (side, template, plan_id) is rejected.
DOSAGE_REQUEST_INT_FIELDS = ("sets", "reps", "frequency_per_day")
DOSAGE_REQUEST_ALLOWED_FIELDS = frozenset(
    (*DOSAGE_REQUEST_INT_FIELDS, "hold_seconds", "parameter_overrides")
)
# Bounds for the free-form ``parameter_overrides`` merge payload.
PARAMETER_OVERRIDES_MAX_ENTRIES = 64
PARAMETER_OVERRIDES_MAX_KEY_LEN = 128
PARAMETER_OVERRIDES_MAX_JSON_BYTES = 4096


class DosageRequestCreate(BaseModel):
    """Caregiver dosage-change request. ``field_changes`` is a non-empty dict
    whose keys must be whitelisted plan-item fields; scalar dosage values are
    bounded and ``parameter_overrides`` is a bounded JSON object merged into
    the item's existing overrides on approval."""

    plan_item_id: uuid.UUID
    field_changes: dict[str, Any] = Field(min_length=1)
    note: str | None = Field(default=None, max_length=500)
    # Outbox idempotency key — a retried POST returns the original row.
    client_request_id: str | None = Field(default=None, max_length=64)

    @field_validator("field_changes")
    @classmethod
    def _validate_field_changes(cls, value: dict[str, Any]) -> dict[str, Any]:
        unknown = set(value) - DOSAGE_REQUEST_ALLOWED_FIELDS
        if unknown:
            raise ValueError(f"field_changes keys not allowed: {sorted(unknown)}")
        for key in DOSAGE_REQUEST_INT_FIELDS:
            if key not in value:
                continue
            v = value[key]
            if isinstance(v, bool) or not isinstance(v, int) or not 1 <= v <= 100:
                raise ValueError(f"field_changes.{key} must be an int in 1..100")
        if "hold_seconds" in value:
            v = value["hold_seconds"]
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not 0 <= v <= 600:
                raise ValueError("field_changes.hold_seconds must be a number in 0..600")
        if "parameter_overrides" in value:
            v = value["parameter_overrides"]
            if not isinstance(v, dict):
                raise ValueError("field_changes.parameter_overrides must be an object")
            if len(v) > PARAMETER_OVERRIDES_MAX_ENTRIES:
                raise ValueError("field_changes.parameter_overrides has too many entries")
            if any(not isinstance(k, str) or len(k) > PARAMETER_OVERRIDES_MAX_KEY_LEN for k in v):
                raise ValueError("field_changes.parameter_overrides keys must be short strings")
            try:
                encoded = json.dumps(v)
            except (TypeError, ValueError):
                raise ValueError(
                    "field_changes.parameter_overrides must be JSON-serializable"
                ) from None
            if len(encoded.encode()) > PARAMETER_OVERRIDES_MAX_JSON_BYTES:
                raise ValueError("field_changes.parameter_overrides is too large")
        return value


class DosageRequestResolve(BaseModel):
    """Clinician resolution of a pending request."""

    action: Literal["approve", "reject"]
    note: str | None = Field(default=None, max_length=500)


class DosageRequestOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    plan_item_id: uuid.UUID
    requested_by: uuid.UUID | None
    field_changes: dict[str, Any]
    note: str | None
    status: DosageRequestStatus
    resolved_by: uuid.UUID | None
    resolved_at: datetime | None
    created_at: datetime
    client_request_id: str | None = None


# ---------------------------------------------------------------------------
# Clinician digest (Phase 7 — batched per-patient overview)
# ---------------------------------------------------------------------------


class ClinicianDigestPatient(BaseModel):
    """One linked patient's row in the clinician digest."""

    patient_id: uuid.UUID
    name: str | None
    sessions_last_7d: int
    mean_quality_last_7d: float | None
    pending_dosage_requests: int
    open_alerts: int
    last_session_at: datetime | None


class ClinicianDigestOut(BaseModel):
    patients: list[ClinicianDigestPatient]


# ---------------------------------------------------------------------------
# Sessions
# ---------------------------------------------------------------------------


class RepResultIn(BaseModel):
    rep_index: int = Field(ge=0)
    peak_angle: float | None = None
    valid: bool = True
    violations: list[Any] = Field(default_factory=list)


class RepResultOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    rep_index: int
    peak_angle: float | None
    valid: bool
    violations: list[Any]


class FormEventIn(BaseModel):
    """One derived fault/cue event from the on-device constraint engine
    (``FaultEvent``/``CueDecision``) — keys and timestamps only, never raw
    landmarks. ``fault_key`` carries the constraint/cue key."""

    exercise_id: str = Field(min_length=1, max_length=64)
    fault_key: str = Field(min_length=1, max_length=128)
    severity: AlertSeverity
    joint_or_landmark: str | None = Field(default=None, max_length=64)
    rep_index: int | None = Field(default=None, ge=0)
    occurred_at_ms: int = Field(ge=0)  # device clock


class SessionRepIn(BaseModel):
    """Per-rep quality score derived on-device (the engine's ``RepScore``)."""

    rep_index: int = Field(ge=0)
    counted: bool = True
    quality_score: float = Field(ge=0, le=100)
    fault_codes: list[Annotated[str, StringConstraints(max_length=128)]] = Field(
        default_factory=list, max_length=64
    )


class SessionCreate(BaseModel):
    plan_item_id: uuid.UUID
    started_at: datetime
    ended_at: datetime | None = None
    completed: bool = False
    summary: dict[str, Any] = Field(default_factory=dict)
    app_version: str | None = Field(default=None, max_length=64)
    model_variant: str | None = Field(default=None, max_length=64)
    rep_results: list[RepResultIn] = Field(default_factory=list)
    # Phase 5 telemetry, persisted atomically with the session row.
    faults: list[FormEventIn] = Field(default_factory=list, max_length=1000)
    rep_scores: list[SessionRepIn] = Field(default_factory=list, max_length=500)
    # Client-generated idempotency key (mobile outbox). A retry with an id
    # that already exists returns the original row instead of duplicating.
    client_request_id: str | None = Field(default=None, max_length=64)


class SessionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    plan_item_id: uuid.UUID | None
    started_at: datetime
    ended_at: datetime | None
    completed: bool
    summary: dict[str, Any]
    app_version: str | None
    model_variant: str | None
    created_at: datetime
    rep_results: list[RepResultOut] = []


# Session recordings — the body IS the mobile ``RecordedSession`` payload
# (apps/mobile/src/lib/sessionRecorder.ts): the landmark-fixture shape plus
# recording metadata, so field aliases keep the client's camelCase keys.


class RepRangeIn(BaseModel):
    """Frame-index range covering one completed rep (inclusive both ends)."""

    model_config = ConfigDict(populate_by_name=True)

    rep_index: int = Field(alias="repIndex", ge=0)
    start_index: int = Field(alias="startIndex", ge=0)
    end_index: int = Field(alias="endIndex", ge=0)


class PoseFrameIn(BaseModel):
    """One recorded pose frame (the engine's ``PoseFrame``). Landmarks stay an
    opaque list — the server stores, never interprets, them."""

    model_config = ConfigDict(populate_by_name=True)

    landmarks: list[dict[str, Any]] = Field(min_length=1)
    timestamp_ms: float = Field(alias="timestampMs", ge=0)
    image_size: dict[str, Any] | None = Field(default=None, alias="imageSize")


class SessionRecordingCreate(BaseModel):
    """``RecordedSession`` upload body (fixture-format JSON + metadata).

    ``session_id`` (JSON ``sessionId``) is the session upload's
    ``client_request_id`` — the mobile keys the recording file to it.
    """

    model_config = ConfigDict(populate_by_name=True)

    exercise_id: str = Field(alias="exerciseId", min_length=1, max_length=64)
    scenario: Literal["recorded"]
    fps: float = Field(ge=0, le=120)
    expected: dict[str, Any] = Field(default_factory=dict)
    client_request_id: str = Field(alias="sessionId", min_length=1, max_length=64)
    recorded_at_ms: int = Field(alias="recordedAtMs", ge=0)
    uploadable: bool
    truncated: bool
    rep_ranges: list[RepRangeIn] = Field(alias="repRanges", max_length=1000)
    frames: list[PoseFrameIn] = Field(min_length=1, max_length=12_000)


class SessionRecordingOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    session_id: uuid.UUID
    patient_id: uuid.UUID
    exercise_id: str
    frame_count: int
    fps: float
    truncated: bool
    uploadable_at_submit: bool
    rep_ranges: list[Any]
    payload: dict[str, Any]
    expires_at: datetime
    created_at: datetime


class SessionLookupOut(BaseModel):
    """Result of ``GET /sessions/lookup`` — the session id owning a
    ``client_request_id`` (mobile recording backfill)."""

    id: uuid.UUID


class PurgeRecordingsResult(BaseModel):
    """Result of ``POST /admin/purge-recordings``."""

    recordings_purged: int


# ---------------------------------------------------------------------------
# Session notes (clinician annotations on a session)
# ---------------------------------------------------------------------------


class SessionNoteCreate(BaseModel):
    body: str = Field(min_length=1, max_length=2000)
    # Outbox idempotency key (see SessionCreate.client_request_id).
    client_request_id: str | None = Field(default=None, max_length=64)


class SessionNoteOut(BaseModel):
    """``author_name`` carries the author's email — the users table has no
    display-name column; NULL once the author account is deleted."""

    id: uuid.UUID
    session_id: uuid.UUID
    author_id: uuid.UUID | None
    author_name: str | None
    body: str
    created_at: datetime


# ---------------------------------------------------------------------------
# Nudges (clinician → patient in-app messages)
# ---------------------------------------------------------------------------


class NudgeCreate(BaseModel):
    body: str = Field(min_length=1, max_length=500)
    kind: Literal["encouragement", "check_in", "form_tip"]
    # Outbox idempotency key (see SessionCreate.client_request_id).
    client_request_id: str | None = Field(default=None, max_length=64)


class NudgeOut(BaseModel):
    """``author_name`` carries the author's email (no display-name column on
    users); NULL once the author account is deleted."""

    id: uuid.UUID
    body: str
    kind: str
    author_name: str | None
    read_at: datetime | None
    created_at: datetime


# Phase 6 read models — derived telemetry (form_event / session_rep) uploaded
# with a session, and the patient-level fault aggregation.


class FormEventOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    exercise_id: str
    fault_key: str
    severity: AlertSeverity
    joint_or_landmark: str | None
    rep_index: int | None
    occurred_at_ms: int
    created_at: datetime


class SessionRepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    rep_index: int
    counted: bool
    quality_score: float
    fault_codes: list[str]


class SessionTelemetryOut(BaseModel):
    faults: list[FormEventOut]
    rep_scores: list[SessionRepOut]


# ---------------------------------------------------------------------------
# Pain
# ---------------------------------------------------------------------------


class PainEntryCreate(BaseModel):
    session_id: uuid.UUID | None = None
    timing: PainTiming
    score: int = Field(ge=0, le=10)
    note: str | None = None
    # Optional body location (e.g. "left_knee") — free-form slug.
    location: str | None = Field(default=None, max_length=64)
    # Client-generated idempotency key (see SessionCreate.client_request_id).
    client_request_id: str | None = Field(default=None, max_length=64)


class PainEntryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    session_id: uuid.UUID | None
    timing: PainTiming
    score: int
    note: str | None
    location: str | None
    created_at: datetime


# ---------------------------------------------------------------------------
# Alerts
# ---------------------------------------------------------------------------


class AlertOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    patient_id: uuid.UUID
    type: AlertType
    severity: AlertSeverity
    payload: dict[str, Any]
    acknowledged_by: uuid.UUID | None
    acknowledged_at: datetime | None
    created_at: datetime


class InactivityCheckResult(BaseModel):
    patients_checked: int
    alerts_created: int


# ---------------------------------------------------------------------------
# Analytics
# ---------------------------------------------------------------------------


class AdherenceOut(BaseModel):
    patient_id: uuid.UUID
    from_date: date
    to_date: date
    planned_sessions: int
    completed_sessions: int
    adherence_pct: float


class RomPoint(BaseModel):
    session_id: uuid.UUID
    recorded_at: datetime
    max_peak_angle: float | None


class PainPoint(BaseModel):
    recorded_at: datetime
    session_id: uuid.UUID | None
    timing: PainTiming
    score: int
    location: str | None = None


# ---------------------------------------------------------------------------
# Consents
# ---------------------------------------------------------------------------


class ConsentCreate(BaseModel):
    consent_type: str = Field(min_length=1, max_length=64)
    granted: bool
    version: str = Field(min_length=1, max_length=32)


class ConsentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    consent_type: str
    granted: bool
    version: str
    timestamp: datetime


# ---------------------------------------------------------------------------
# AI endpoints (/api/v1/ai/*) — SSE-streaming endpoints return
# text/event-stream, so only request bodies are modeled here.
# ---------------------------------------------------------------------------


class AiChatMessage(BaseModel):
    """One chat turn. The route keeps only the last 12 messages (mirrors the
    worker), so the list itself is unbounded here."""

    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=4000)


class AiChatRequest(BaseModel):
    messages: list[AiChatMessage] = Field(min_length=1)


class AiSessionSummaryRequest(BaseModel):
    session_id: uuid.UUID


class AiMotivationRequest(BaseModel):
    locale: Language = Language.EN


class AiClinicianBriefRequest(BaseModel):
    patient_id: uuid.UUID
