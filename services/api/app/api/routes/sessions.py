"""Exercise sessions — patient writes (summary + nested rep_results + Phase 5
derived telemetry), all roles read scoped by care links.

Also hosts the consented session-recording endpoints: the ONLY surface that
accepts raw landmark sequences, gated on a ``recording_upload`` consent grant
and a request size cap."""

import uuid
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbDep, assert_patient_access, linked_patient_ids
from app.models import (
    Consent,
    ExerciseTemplate,
    FormEvent,
    Plan,
    PlanItem,
    RepResult,
    Role,
    Session,
    SessionRecording,
    SessionRep,
)
from app.schemas import (
    FormEventOut,
    RepResultOut,
    SessionCreate,
    SessionLookupOut,
    SessionOut,
    SessionRecordingCreate,
    SessionRecordingOut,
    SessionRepOut,
    SessionTelemetryOut,
)
from app.services.alerts import evaluate_session_alerts
from app.services.recordings import recording_expired

router = APIRouter(prefix="/sessions", tags=["sessions"])

# Consent type the mobile writes via POST /consents when the patient opts in
# to recording upload (apps/mobile/src/lib/consent.ts).
RECORDING_UPLOAD_CONSENT_TYPE = "recording_upload"

# Upload cap for the recording body — a hard-capped recording (~12 min at
# 15 fps, decimated) lands well under this; larger bodies are rejected 413.
RECORDING_MAX_BYTES = 8 * 1024 * 1024


def _session_out(session: Session) -> SessionOut:
    out = SessionOut.model_validate(session)
    out.rep_results = [RepResultOut.model_validate(r) for r in session.rep_results]
    return out


async def _session_by_client_request_id(db: AsyncSession, client_request_id: str) -> Session | None:
    result = await db.execute(
        select(Session)
        .options(selectinload(Session.rep_results))
        .where(Session.client_request_id == client_request_id)
    )
    return result.scalar_one_or_none()


def _dedupe_out(existing: Session, user_id: uuid.UUID, response: Response) -> SessionOut:
    """Serialize a dedupe-hit row. The idempotency key is globally unique, so
    a hit belonging to another patient means a bad/guessed key → 409 rather
    than leaking the row."""
    if existing.patient_id != user_id:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="client_request_id already used")
    # 200 (not 201) signals "already existed" — the mobile outbox accepts any
    # 2xx as synced.
    response.status_code = status.HTTP_200_OK
    return _session_out(existing)


@router.post("", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
async def create_session(
    body: SessionCreate, user: CurrentUser, db: DbDep, response: Response
) -> SessionOut:
    """Record a session — patients only, for one of their own plan items.

    Body carries the session summary plus nested ``rep_results``; server-side
    alert rules are evaluated on ingest.

    Idempotency: ``client_request_id`` (sent by the mobile outbox) is unique;
    a retry with an already-stored id returns the original row with 200
    instead of creating a duplicate.
    """
    if user.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only patients record sessions")

    # Dedupe fast path — a retry of an already-recorded upload.
    if body.client_request_id is not None:
        existing = await _session_by_client_request_id(db, body.client_request_id)
        if existing is not None:
            return _dedupe_out(existing, user.id, response)

    result = await db.execute(
        select(PlanItem)
        .join(Plan, PlanItem.plan_id == Plan.id)
        .where(PlanItem.id == body.plan_item_id, Plan.patient_id == user.id)
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan item not found")

    session = Session(
        patient_id=user.id,
        plan_item_id=body.plan_item_id,
        started_at=body.started_at,
        ended_at=body.ended_at,
        completed=body.completed,
        summary=body.summary,
        app_version=body.app_version,
        model_variant=body.model_variant,
        client_request_id=body.client_request_id,
    )
    try:
        db.add(session)
        await db.flush()
        for rep in body.rep_results:
            db.add(
                RepResult(
                    session_id=session.id,
                    rep_index=rep.rep_index,
                    peak_angle=rep.peak_angle,
                    valid=rep.valid,
                    violations=rep.violations,
                )
            )
        # Phase 5 derived telemetry, atomically with the session row. A
        # dedupe hit (client_request_id replay) returns above before any of
        # this runs, so retries never duplicate telemetry rows.
        for score in body.rep_scores:
            db.add(
                SessionRep(
                    session_id=session.id,
                    patient_id=user.id,
                    rep_index=score.rep_index,
                    counted=score.counted,
                    quality_score=score.quality_score,
                    fault_codes=score.fault_codes,
                )
            )
        for fault in body.faults:
            db.add(
                FormEvent(
                    session_id=session.id,
                    patient_id=user.id,
                    exercise_id=fault.exercise_id,
                    fault_key=fault.fault_key,
                    severity=fault.severity.value,
                    joint_or_landmark=fault.joint_or_landmark,
                    rep_index=fault.rep_index,
                    occurred_at_ms=fault.occurred_at_ms,
                )
            )
        await db.flush()

        await evaluate_session_alerts(db, session)
        await db.commit()
    except IntegrityError:
        # Lost a concurrent-insert race on the client_request_id unique
        # index → the other transaction's row is the canonical one.
        await db.rollback()
        if body.client_request_id is None:
            raise
        existing = await _session_by_client_request_id(db, body.client_request_id)
        if existing is None:
            raise  # a different constraint tripped — not a dedupe race
        return _dedupe_out(existing, user.id, response)

    # Normalize column attributes to the stored representation (SQLite drops
    # tzinfo; Postgres returns timestamptz) so a create response and a
    # dedupe-hit response serialize identically.
    await db.refresh(session)
    refreshed = await db.execute(
        select(Session).options(selectinload(Session.rep_results)).where(Session.id == session.id)
    )
    return _session_out(refreshed.scalar_one())


@router.get("", response_model=list[SessionOut])
async def list_sessions(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
    plan_item_id: uuid.UUID | None = Query(default=None),
    completed: bool | None = Query(default=None),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
) -> list[SessionOut]:
    """List sessions, scoped by role and care links.

    - patient/self_user: only their own
    - clinician/caregiver: only linked patients' (optionally narrowed by
      ``patient_id`` — must be linked)
    - admin: everything
    """
    stmt = select(Session).options(selectinload(Session.rep_results))

    if user.role in (Role.PATIENT, Role.SELF_USER):
        if patient_id is not None and patient_id != user.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access other patients")
        stmt = stmt.where(Session.patient_id == user.id)
    elif user.role == Role.ADMIN:
        if patient_id is not None:
            stmt = stmt.where(Session.patient_id == patient_id)
    else:  # clinician / caregiver — active links only
        linked = linked_patient_ids(user.id)
        if patient_id is not None:
            stmt = stmt.where(Session.patient_id == patient_id).where(
                Session.patient_id.in_(linked)
            )
        else:
            stmt = stmt.where(Session.patient_id.in_(linked))

    if plan_item_id is not None:
        stmt = stmt.where(Session.plan_item_id == plan_item_id)
    if completed is not None:
        stmt = stmt.where(Session.completed == completed)
    if from_dt is not None:
        stmt = stmt.where(Session.started_at >= from_dt)
    if to_dt is not None:
        stmt = stmt.where(Session.started_at <= to_dt)

    stmt = stmt.order_by(Session.started_at.desc())
    result = await db.execute(stmt)
    return [_session_out(s) for s in result.scalars().all()]


@router.get("/lookup", response_model=SessionLookupOut)
async def lookup_session_by_client_request_id(
    user: CurrentUser,
    db: DbDep,
    client_request_id: str = Query(min_length=1, max_length=64),
) -> SessionLookupOut:
    """Resolve a ``client_request_id`` to the caller's own session id.

    Used by the mobile client to backfill recordings for sessions synced
    before the recording feature existed. Strictly scoped to the
    authenticated patient — never resolves another patient's key.
    """
    if user.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Only patients look up their own sessions"
        )
    result = await db.execute(
        select(Session.id).where(
            Session.patient_id == user.id,
            Session.client_request_id == client_request_id,
        )
    )
    session_id = result.scalar_one_or_none()
    if session_id is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    return SessionLookupOut(id=session_id)


@router.get("/{session_id}", response_model=SessionOut)
async def get_session(session_id: uuid.UUID, user: CurrentUser, db: DbDep) -> SessionOut:
    """Fetch one session (role- + link-scoped)."""
    result = await db.execute(
        select(Session).options(selectinload(Session.rep_results)).where(Session.id == session_id)
    )
    session = result.scalar_one_or_none()
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    await assert_patient_access(db, user, session.patient_id)
    return _session_out(session)


@router.get("/{session_id}/telemetry", response_model=SessionTelemetryOut)
async def get_session_telemetry(
    session_id: uuid.UUID, user: CurrentUser, db: DbDep
) -> SessionTelemetryOut:
    """Derived telemetry for one session — the fault events and per-rep
    quality scores uploaded with it (Phase 5 ingest, Phase 6 read).

    Same scoping as the session itself (patient / linked clinician /
    caregiver / admin): unlike raw recordings, derived telemetry carries no
    landmarks, so caregivers may read it."""
    session = await db.get(Session, session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    await assert_patient_access(db, user, session.patient_id)

    faults = (
        (
            await db.execute(
                select(FormEvent)
                .where(FormEvent.session_id == session_id)
                .order_by(FormEvent.occurred_at_ms)
            )
        )
        .scalars()
        .all()
    )
    rep_scores = (
        (
            await db.execute(
                select(SessionRep)
                .where(SessionRep.session_id == session_id)
                .order_by(SessionRep.rep_index)
            )
        )
        .scalars()
        .all()
    )
    return SessionTelemetryOut(
        faults=[FormEventOut.model_validate(e) for e in faults],
        rep_scores=[SessionRepOut.model_validate(r) for r in rep_scores],
    )


# --- Session recordings (consented landmark-sequence upload) -------------------


def _recording_out(recording: SessionRecording) -> SessionRecordingOut:
    return SessionRecordingOut.model_validate(recording)


async def _has_recording_consent(db: AsyncSession, patient_id: uuid.UUID) -> bool:
    """True when the patient's LATEST ``recording_upload`` consent row grants
    permission. Consents are append-only history, so the newest row wins."""
    result = await db.execute(
        select(Consent.granted)
        .where(Consent.user_id == patient_id, Consent.consent_type == RECORDING_UPLOAD_CONSENT_TYPE)
        .order_by(Consent.timestamp.desc())
        .limit(1)
    )
    return result.scalar_one_or_none() is True


@router.post(
    "/{session_id}/recording",
    response_model=SessionRecordingOut,
    status_code=status.HTTP_201_CREATED,
)
async def upload_session_recording(
    session_id: uuid.UUID,
    body: SessionRecordingCreate,
    request: Request,
    user: CurrentUser,
    db: DbDep,
) -> SessionRecordingOut:
    """Store one recorded landmark sequence for a session (patient only).

    The body is the mobile ``RecordedSession`` payload (fixture-format JSON +
    metadata). Checks: body under ``RECORDING_MAX_BYTES`` (413); caller is the
    session's patient; a granted ``recording_upload`` consent is on file
    (403); ``exerciseId`` matches the session's plan-item exercise and, when
    the session carries a ``client_request_id``, ``sessionId`` equals it
    (422 — the mobile keys the recording file to the session upload's
    idempotency key); one recording per session (409 on duplicates).
    """
    if user.role != Role.PATIENT:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only patients upload recordings")

    # Size cap — Content-Length fast path (rejects before the parsed body is
    # trusted) plus a parsed-payload backstop for chunked/missing headers.
    content_length = request.headers.get("content-length")
    if (
        content_length is not None
        and content_length.isdigit()
        and int(content_length) > RECORDING_MAX_BYTES
    ):
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, detail="Recording too large")
    if len(body.model_dump_json(by_alias=True, exclude_none=True).encode()) > RECORDING_MAX_BYTES:
        raise HTTPException(status.HTTP_413_CONTENT_TOO_LARGE, detail="Recording too large")

    session = await db.get(Session, session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    if session.patient_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access other patients")

    if not await _has_recording_consent(db, user.id):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Recording upload consent not granted"
        )

    exercise_key: str | None = None
    if session.plan_item_id is not None:
        plan_item = await db.get(PlanItem, session.plan_item_id)
        if plan_item is not None:
            template = await db.get(ExerciseTemplate, plan_item.exercise_template_id)
            exercise_key = template.key if template is not None else None
    if exercise_key != body.exercise_id:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="exerciseId does not match the session's exercise",
        )

    if (
        session.client_request_id is not None
        and session.client_request_id != body.client_request_id
    ):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="sessionId does not match the session's upload id",
        )

    existing = await db.execute(
        select(SessionRecording.id).where(SessionRecording.session_id == session.id)
    )
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="Recording already exists for this session"
        )

    recording = SessionRecording(
        session_id=session.id,
        patient_id=user.id,
        exercise_id=body.exercise_id,
        frame_count=len(body.frames),
        fps=body.fps,
        truncated=body.truncated,
        uploadable_at_submit=body.uploadable,
        rep_ranges=[r.model_dump(by_alias=True) for r in body.rep_ranges],
        payload=body.model_dump(by_alias=True, mode="json", exclude_none=True),
    )
    try:
        db.add(recording)
        await db.commit()
    except IntegrityError:
        # Lost a concurrent-insert race on the unique session_id — one
        # recording per session stands.
        await db.rollback()
        raise HTTPException(
            status.HTTP_409_CONFLICT, detail="Recording already exists for this session"
        ) from None
    await db.refresh(recording)
    return _recording_out(recording)


@router.get("/{session_id}/recording", response_model=SessionRecordingOut)
async def get_session_recording(
    session_id: uuid.UUID, user: CurrentUser, db: DbDep
) -> SessionRecordingOut:
    """Fetch a session's recording — the patient's own, or a clinician /
    admin via care link. Caregivers are logistics-only (plan D4): raw
    landmark sequences are clinical data and are excluded."""
    result = await db.execute(
        select(SessionRecording).where(SessionRecording.session_id == session_id)
    )
    recording = result.scalar_one_or_none()
    # DPDP retention: past expires_at the recording is treated as gone.
    if recording is None or recording_expired(recording):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Recording not found")
    if user.role == Role.CAREGIVER:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Caregivers cannot access recordings")
    await assert_patient_access(db, user, recording.patient_id)
    return _recording_out(recording)
