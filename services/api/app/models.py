"""SQLAlchemy 2.x ORM models — PhysioMirror data model (spec section 7).

Conventions:
- UUID primary keys (``uuid4``, generated client-side).
- ``created_at``/``updated_at`` on every table.
- JSONB columns on Postgres; the ``JSONB_COMPAT`` variant compiles to plain
  JSON on SQLite so the test suite can run without Postgres.
- ``care_links`` is THE authorization basis: clinicians and caregivers may
  only touch patients they are linked to.
- Deletion cascades are declared on the FKs so hard-deleting a ``users`` row
  erases that user's owned data (DPDP erasure). ``plans.clinician_id``,
  ``sessions.plan_item_id``, ``pain_entries.session_id`` and
  ``alerts.acknowledged_by`` use ``SET NULL`` so deleting a referenced row
  does not destroy patient history.
"""

import uuid
from datetime import UTC, date, datetime, timedelta
from enum import StrEnum
from typing import Any

import sqlalchemy as sa
from sqlalchemy import JSON, DateTime, ForeignKey, Uuid, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.config import get_settings
from app.db import Base

# JSONB on Postgres, plain JSON on SQLite (tests).
JSONB_COMPAT = JSONB().with_variant(JSON(), "sqlite")


def _enum(e: type[StrEnum], name: str) -> sa.Enum:
    """Native PG enum / CHECK'd VARCHAR on SQLite, persisting *values*
    (``patient``, ``en`` …) rather than member names — matches the spec."""
    return sa.Enum(e, name=name, values_callable=lambda x: [m.value for m in x])


def utcnow() -> datetime:
    """Timezone-aware UTC now (used for mutable defaults / comparisons)."""
    return datetime.now(UTC)


def _recording_expires_at() -> datetime:
    """Default ``session_recording.expires_at`` — upload time plus the
    configured retention window (``RECORDING_RETENTION_DAYS``)."""
    return utcnow() + timedelta(days=get_settings().recording_retention_days)


class Role(StrEnum):
    """User roles — the RBAC axis for the whole API."""

    PATIENT = "patient"
    CLINICIAN = "clinician"
    CAREGIVER = "caregiver"
    ADMIN = "admin"
    # Phase 7 (D6): self-serve wellness user — the account IS the patient
    # record (self_user.id == patient_id); no care links, no clinician.
    SELF_USER = "self_user"


class Language(StrEnum):
    """Preferred UI language."""

    EN = "en"
    HI = "hi"
    MR = "mr"


class CareLinkRole(StrEnum):
    """Role a linked user plays toward a patient."""

    CLINICIAN = "clinician"
    CAREGIVER = "caregiver"


class PlanStatus(StrEnum):
    DRAFT = "draft"
    ACTIVE = "active"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class Side(StrEnum):
    LEFT = "left"
    RIGHT = "right"
    BOTH = "both"


class PainTiming(StrEnum):
    BEFORE = "before"
    AFTER = "after"
    ADHOC = "adhoc"


class AlertType(StrEnum):
    PAIN_INCREASE = "pain_increase"
    HIGH_PAIN = "high_pain"
    SAFETY_VIOLATIONS = "safety_violations"
    INACTIVITY = "inactivity"


class AlertSeverity(StrEnum):
    INFO = "info"
    WARNING = "warning"
    CRITICAL = "critical"


class DosageRequestStatus(StrEnum):
    """Lifecycle of a caregiver dosage-change request (Phase 7, plan D4)."""

    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"


class TimestampMixin:
    """``created_at``/``updated_at`` columns shared by every table."""

    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )


class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    email: Mapped[str] = mapped_column(sa.String(320), unique=True, index=True)
    phone: Mapped[str | None] = mapped_column(sa.String(32))
    password_hash: Mapped[str] = mapped_column(sa.String(255))
    role: Mapped[Role] = mapped_column(_enum(Role, "user_role"))
    preferred_language: Mapped[Language] = mapped_column(
        _enum(Language, "preferred_language"), default=Language.EN
    )

    patient_profile: Mapped["PatientProfile | None"] = relationship(
        back_populates="user", cascade="all, delete-orphan", lazy="raise_on_sql"
    )
    clinician_profile: Mapped["ClinicianProfile | None"] = relationship(
        back_populates="user", cascade="all, delete-orphan", lazy="raise_on_sql"
    )


class PatientProfile(TimestampMixin, Base):
    __tablename__ = "patient_profiles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    surgery_type: Mapped[str | None] = mapped_column(sa.String(255))
    surgery_date: Mapped[date | None] = mapped_column(sa.Date)
    notes: Mapped[str | None] = mapped_column(sa.Text)

    user: Mapped[User] = relationship(back_populates="patient_profile", lazy="raise_on_sql")


class ClinicianProfile(TimestampMixin, Base):
    __tablename__ = "clinician_profiles"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), unique=True
    )
    registration_number: Mapped[str | None] = mapped_column(sa.String(64))
    specialty: Mapped[str | None] = mapped_column(sa.String(128))
    organization: Mapped[str | None] = mapped_column(sa.String(255))

    user: Mapped[User] = relationship(back_populates="clinician_profile", lazy="raise_on_sql")


# Default permission set granted to a care link, derived from its role.
# Caregivers are logistics-only (read); clinicians read and write.
CARE_LINK_DEFAULT_PERMISSIONS: dict[CareLinkRole, list[str]] = {
    CareLinkRole.CLINICIAN: ["read", "write"],
    CareLinkRole.CAREGIVER: ["read"],
}


class CareLink(TimestampMixin, Base):
    """Patient ↔ clinician/caregiver link — the authorization basis.

    A link only grants access while it is active: ``revoked_at`` NULL and
    ``expires_at`` either NULL or in the future (enforced in
    ``deps.is_linked`` / ``deps.linked_patient_ids``)."""

    __tablename__ = "care_links"
    __table_args__ = (sa.UniqueConstraint("patient_id", "linked_user_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    linked_user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    relationship: Mapped[str] = mapped_column(sa.String(64))
    role: Mapped[CareLinkRole] = mapped_column(_enum(CareLinkRole, "care_link_role"))
    # What the linked user may do — defaults derive from ``role``
    # (``CARE_LINK_DEFAULT_PERMISSIONS``) when the caller omits them.
    permissions: Mapped[list[Any]] = mapped_column(
        JSONB_COMPAT, default=list, server_default="[]"
    )
    # Who granted the link; SET NULL so the audit trail survives the
    # grantor's account deletion.
    granted_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class ExerciseTemplate(TimestampMixin, Base):
    __tablename__ = "exercise_templates"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    key: Mapped[str] = mapped_column(sa.String(64), unique=True, index=True)
    version: Mapped[int] = mapped_column(sa.Integer, default=1)
    definition: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT)
    # True → clinician-prescribed only (fail closed). False → wellness-safe,
    # visible to and usable by ``self_user`` accounts. Populated from
    # ``definition.clinicalOnly`` at seed/upsert time.
    clinical_only: Mapped[bool] = mapped_column(
        sa.Boolean, default=True, server_default=sa.true(), nullable=False
    )


class ProtocolTemplate(TimestampMixin, Base):
    """A multi-week exercise protocol keyed by indication (Phase 8).

    ``weeks`` is a JSONB list of week objects, each ``{"week": n, "items":
    [{exercise_template_key, sets, reps, hold_seconds,
    frequency_per_day}, ...]}``. ``clinician_reviewed`` stays false until a
    clinician has reviewed the dosage values — seeded protocols are
    placeholders, not clinical advice."""

    __tablename__ = "protocol_template"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    key: Mapped[str] = mapped_column(sa.String(64), unique=True, index=True)
    indication: Mapped[str] = mapped_column(sa.String(255))
    name: Mapped[str] = mapped_column(sa.String(255))
    weeks: Mapped[list[Any]] = mapped_column(JSONB_COMPAT)
    clinician_reviewed: Mapped[bool] = mapped_column(
        sa.Boolean, default=False, server_default=sa.false(), nullable=False
    )


class Plan(TimestampMixin, Base):
    __tablename__ = "plans"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    clinician_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    start_date: Mapped[date] = mapped_column(sa.Date)
    end_date: Mapped[date | None] = mapped_column(sa.Date)
    status: Mapped[PlanStatus] = mapped_column(
        _enum(PlanStatus, "plan_status"), default=PlanStatus.DRAFT
    )

    items: Mapped[list["PlanItem"]] = relationship(
        back_populates="plan",
        cascade="all, delete-orphan",
        lazy="raise_on_sql",
        order_by="PlanItem.created_at",
    )


class PlanItem(TimestampMixin, Base):
    __tablename__ = "plan_items"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"))
    exercise_template_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("exercise_templates.id", ondelete="RESTRICT")
    )
    side: Mapped[Side] = mapped_column(_enum(Side, "body_side"), default=Side.BOTH)
    sets: Mapped[int] = mapped_column(sa.Integer)
    reps: Mapped[int] = mapped_column(sa.Integer)
    hold_seconds: Mapped[float] = mapped_column(sa.Float, default=0)
    frequency_per_day: Mapped[int] = mapped_column(sa.Integer, default=1)
    parameter_overrides: Mapped[dict[str, Any]] = mapped_column(
        JSONB_COMPAT, default=dict, server_default="{}"
    )

    plan: Mapped[Plan] = relationship(back_populates="items", lazy="raise_on_sql")


class Session(TimestampMixin, Base):
    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    plan_item_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("plan_items.id", ondelete="SET NULL")
    )
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    completed: Mapped[bool] = mapped_column(sa.Boolean, default=False)
    summary: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT, default=dict, server_default="{}")
    app_version: Mapped[str | None] = mapped_column(sa.String(64))
    model_variant: Mapped[str | None] = mapped_column(sa.String(64))
    # Idempotency key sent by the mobile outbox; NULLs are distinct in the
    # unique index on both Postgres and SQLite, so rows without one never
    # conflict.
    client_request_id: Mapped[str | None] = mapped_column(sa.String(64), unique=True, index=True)

    rep_results: Mapped[list["RepResult"]] = relationship(
        back_populates="session",
        cascade="all, delete-orphan",
        lazy="raise_on_sql",
        order_by="RepResult.rep_index",
    )


class RepResult(TimestampMixin, Base):
    __tablename__ = "rep_results"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"))
    rep_index: Mapped[int] = mapped_column(sa.Integer)
    peak_angle: Mapped[float | None] = mapped_column(sa.Float)
    valid: Mapped[bool] = mapped_column(sa.Boolean, default=True)
    violations: Mapped[list[Any]] = mapped_column(JSONB_COMPAT, default=list, server_default="[]")

    session: Mapped[Session] = relationship(back_populates="rep_results", lazy="raise_on_sql")


class PainEntry(TimestampMixin, Base):
    __tablename__ = "pain_entries"
    __table_args__ = (sa.CheckConstraint("score >= 0 AND score <= 10", name="pain_score_range"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    session_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("sessions.id", ondelete="SET NULL")
    )
    timing: Mapped[PainTiming] = mapped_column(_enum(PainTiming, "pain_timing"))
    score: Mapped[int] = mapped_column(sa.Integer)
    note: Mapped[str | None] = mapped_column(sa.Text)
    # Optional body location the pain refers to (e.g. "left_knee") — free-form
    # slug sent by the mobile client, never interpreted server-side.
    location: Mapped[str | None] = mapped_column(sa.String(64))
    # Idempotency key sent by the mobile outbox (see Session.client_request_id).
    client_request_id: Mapped[str | None] = mapped_column(sa.String(64), unique=True, index=True)


class Alert(TimestampMixin, Base):
    __tablename__ = "alerts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    type: Mapped[AlertType] = mapped_column(_enum(AlertType, "alert_type"))
    severity: Mapped[AlertSeverity] = mapped_column(_enum(AlertSeverity, "alert_severity"))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT, default=dict, server_default="{}")
    acknowledged_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Consent(Base):
    """Consent record (DPDP-style). Uses ``timestamp`` per spec instead of the
    created/updated pair — consent rows are immutable."""

    __tablename__ = "consents"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    consent_type: Mapped[str] = mapped_column(sa.String(64))
    granted: Mapped[bool] = mapped_column(sa.Boolean)
    version: Mapped[str] = mapped_column(sa.String(32))
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class AiSummary(Base):
    """One LLM session summary per exercise session — the cache behind
    ``POST /ai/session-summary``; a repeat request replays the stored row
    without a model call. Mirrors the worker's ``ai_summaries`` D1 table."""

    __tablename__ = "ai_summaries"

    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sessions.id", ondelete="CASCADE"), primary_key=True
    )
    summary: Mapped[str] = mapped_column(sa.Text)
    model: Mapped[str] = mapped_column(sa.String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class AiCache(Base):
    """Short-TTL key/value cache for insights / motivation / clinician
    briefs. ``key`` encodes scope + locale; ``created_at`` is compared
    against each endpoint's TTL window. Mirrors the worker's ``ai_cache``."""

    __tablename__ = "ai_cache"

    key: Mapped[str] = mapped_column(sa.String(255), primary_key=True)
    payload: Mapped[str] = mapped_column(sa.Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RefreshToken(Base):
    """Persisted refresh-token record (rotation + revocation).

    Only the token id (``jti``) is stored — the signed JWT itself is the
    credential. Refresh rotates: the presented token's row is revoked and a
    new row is issued, so a replayed refresh token is rejected.
    """

    __tablename__ = "refresh_tokens"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


# ---------------------------------------------------------------------------
# Phase 5 telemetry (docs/SANCHALAN_PLAN.md) — derived metrics only. Nothing
# here stores raw landmarks except ``session_recording``, which is gated on an
# explicit ``recording_upload`` consent grant at upload time.
# ---------------------------------------------------------------------------


class FormEvent(Base):
    """One derived fault/cue event emitted by the on-device constraint engine
    and uploaded with its session. Keys + timestamps only — no landmarks."""

    __tablename__ = "form_event"
    __table_args__ = (
        sa.Index("ix_form_event_patient_time", "patient_id", "occurred_at_ms"),
        sa.Index("ix_form_event_session_id", "session_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"))
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    exercise_id: Mapped[str] = mapped_column(sa.String(64))
    fault_key: Mapped[str] = mapped_column(sa.String(128))
    severity: Mapped[str] = mapped_column(sa.String(32))
    joint_or_landmark: Mapped[str | None] = mapped_column(sa.String(64))
    rep_index: Mapped[int | None] = mapped_column(sa.Integer)
    occurred_at_ms: Mapped[int] = mapped_column(sa.BigInteger)  # device clock
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class SessionRep(Base):
    """Per-rep quality score derived on-device (the engine's ``RepScore``),
    uploaded with its session."""

    __tablename__ = "session_rep"
    __table_args__ = (sa.Index("ix_session_rep_session_id", "session_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"))
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    rep_index: Mapped[int] = mapped_column(sa.Integer)
    counted: Mapped[bool] = mapped_column(sa.Boolean)
    quality_score: Mapped[float] = mapped_column(sa.Float)
    fault_codes: Mapped[list[Any]] = mapped_column(JSONB_COMPAT, default=list, server_default="[]")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class PlanChange(Base):
    """Append-only audit log of plan mutations (Phase 5). Rows are written by
    the plan create/update endpoints; ``actor_id`` is SET NULL so a deleted
    clinician account does not destroy the patient's plan history."""

    __tablename__ = "plan_change"
    __table_args__ = (sa.Index("ix_plan_change_plan_id", "plan_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    plan_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plans.id", ondelete="CASCADE"))
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    actor_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id", ondelete="SET NULL"))
    # Stored as a plain string — the role label captured at write time,
    # decoupled from enum evolution (e.g. the planned ``self_user`` role).
    actor_role: Mapped[str] = mapped_column(sa.String(32))
    change_type: Mapped[str] = mapped_column(sa.String(64))
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT, default=dict, server_default="{}")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class DosageRequest(Base):
    """A caregiver's request to change plan-item dosage, queued for the
    linked clinician (Phase 7, plan D4 — caregivers are logistics-only and
    can never mutate dosage directly).

    ``field_changes`` holds a whitelisted subset of ``plan_items`` columns
    (``sets``/``reps``/``frequency_per_day``/``hold_seconds``/
    ``parameter_overrides``), validated at ingest. Approving applies them
    onto the plan item and writes a ``plan_change`` audit row, atomically.

    ``status``/``requested_by``/``resolved_by`` follow the ``plan_change``
    convention: plain strings / SET NULL so audit rows survive account
    deletion (``CASCADE`` on ``patient_id``/``plan_item_id`` removes the
    request with its subject)."""

    __tablename__ = "dosage_request"
    __table_args__ = (
        sa.Index("ix_dosage_request_patient_status", "patient_id", "status"),
        sa.Index("ix_dosage_request_status", "status"),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    plan_item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("plan_items.id", ondelete="CASCADE"))
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    field_changes: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT)
    note: Mapped[str | None] = mapped_column(sa.String(500))
    status: Mapped[str] = mapped_column(
        sa.String(32), default=DosageRequestStatus.PENDING, server_default="pending"
    )
    resolved_by: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    # Mobile outbox idempotency key — unique partial index in the migration.
    client_request_id: Mapped[str | None] = mapped_column(sa.String(64))


class SessionRecording(Base):
    """A consented landmark-sequence recording of one session (fixture-format
    JSON), for clinician stick-figure replay. The ONLY table that holds raw
    landmark data — uploads require a ``recording_upload`` consent grant.
    One recording per session (unique ``session_id``)."""

    __tablename__ = "session_recording"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("sessions.id", ondelete="CASCADE"), unique=True
    )
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    exercise_id: Mapped[str] = mapped_column(sa.String(64))
    frame_count: Mapped[int] = mapped_column(sa.Integer)
    fps: Mapped[float] = mapped_column(sa.Float)
    truncated: Mapped[bool] = mapped_column(sa.Boolean)
    uploadable_at_submit: Mapped[bool] = mapped_column(sa.Boolean)
    rep_ranges: Mapped[list[Any]] = mapped_column(JSONB_COMPAT, default=list, server_default="[]")
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB_COMPAT)
    # DPDP retention: recordings are purged after ``RECORDING_RETENTION_DAYS``
    # (default 90). Expired rows read as 404 and are deleted by
    # POST /admin/purge-recordings.
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=_recording_expires_at, nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )


class SessionNote(TimestampMixin, Base):
    """A clinician's annotation on one exercise session (Phase 9).

    Visible to the linked clinician, admin, and the patient themself —
    this is a research prototype, so notes are transparent to the subject.
    ``author_id`` is SET NULL so the note survives the author's account
    deletion (``author_name`` then reads NULL)."""

    __tablename__ = "session_note"
    __table_args__ = (sa.Index("ix_session_note_session_id", "session_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    session_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sessions.id", ondelete="CASCADE"))
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    body: Mapped[str] = mapped_column(sa.Text)
    # Outbox idempotency key (see Session.client_request_id) — globally
    # unique so a retried POST dedupes instead of double-annotating.
    client_request_id: Mapped[str | None] = mapped_column(sa.String(64), unique=True, index=True)


class Nudge(Base):
    """A clinician→patient in-app encouragement / check-in message (Phase 9).

    Patient-facing only: caregivers can neither send nor read nudges.
    ``author_id`` is SET NULL so a deleted clinician's nudges survive in the
    patient's inbox; ``read_at`` is set once by ``POST /nudges/{id}/read``
    (idempotent)."""

    __tablename__ = "nudge"
    __table_args__ = (sa.Index("ix_nudge_patient_created", "patient_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    patient_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    author_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    body: Mapped[str] = mapped_column(sa.Text)
    # Plain string, validated against the allowed set in NudgeCreate —
    # enum-free like plan_change.actor_role so values evolve without
    # migrations.
    kind: Mapped[str] = mapped_column(sa.String(32))
    read_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    # Outbox idempotency key — globally unique (see Session.client_request_id).
    client_request_id: Mapped[str | None] = mapped_column(sa.String(64), unique=True, index=True)
