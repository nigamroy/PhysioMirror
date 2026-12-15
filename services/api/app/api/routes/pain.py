"""Pain entries — patients write; all roles read scoped by care links."""

import uuid
from datetime import datetime

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import CurrentUser, DbDep, linked_patient_ids
from app.models import PainEntry, PainTiming, Role, Session
from app.schemas import PainEntryCreate, PainEntryOut
from app.services.alerts import evaluate_pain_entry_alerts

router = APIRouter(prefix="/pain-entries", tags=["pain"])


async def _pain_entry_by_client_request_id(
    db: AsyncSession, client_request_id: str
) -> PainEntry | None:
    result = await db.execute(
        select(PainEntry).where(PainEntry.client_request_id == client_request_id)
    )
    return result.scalar_one_or_none()


def _dedupe_out(existing: PainEntry, user_id: uuid.UUID, response: Response) -> PainEntryOut:
    """Serialize a dedupe-hit row. The idempotency key is globally unique, so
    a hit belonging to another patient means a bad/guessed key → 409 rather
    than leaking the row."""
    if existing.patient_id != user_id:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="client_request_id already used")
    # 200 (not 201) signals "already existed" — the mobile outbox accepts any
    # 2xx as synced.
    response.status_code = status.HTTP_200_OK
    return PainEntryOut.model_validate(existing)


@router.post("", response_model=PainEntryOut, status_code=status.HTTP_201_CREATED)
async def create_pain_entry(
    body: PainEntryCreate, user: CurrentUser, db: DbDep, response: Response
) -> PainEntryOut:
    """Record a pain score — patients only (caregivers are read-only).

    Alert rules evaluated on write: score >= 8 → critical ``high_pain``;
    ``after - before >= 3`` for the same session → ``pain_increase``.

    Idempotency: ``client_request_id`` (sent by the mobile outbox) is unique;
    a retry with an already-stored id returns the original row with 200
    instead of creating a duplicate.
    """
    if user.role != Role.PATIENT:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only patients record pain entries")

    # Dedupe fast path — a retry of an already-recorded upload.
    if body.client_request_id is not None:
        existing = await _pain_entry_by_client_request_id(db, body.client_request_id)
        if existing is not None:
            return _dedupe_out(existing, user.id, response)

    if body.session_id is not None:
        session = await db.get(Session, body.session_id)
        if session is None or session.patient_id != user.id:
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")

    entry = PainEntry(
        patient_id=user.id,
        session_id=body.session_id,
        timing=body.timing,
        score=body.score,
        note=body.note,
        location=body.location,
        client_request_id=body.client_request_id,
    )
    try:
        db.add(entry)
        await db.flush()
        await evaluate_pain_entry_alerts(db, entry)
        await db.commit()
    except IntegrityError:
        # Lost a concurrent-insert race on the client_request_id unique
        # index → the other transaction's row is the canonical one.
        await db.rollback()
        if body.client_request_id is None:
            raise
        existing = await _pain_entry_by_client_request_id(db, body.client_request_id)
        if existing is None:
            raise  # a different constraint tripped — not a dedupe race
        return _dedupe_out(existing, user.id, response)
    return PainEntryOut.model_validate(entry)


@router.get("", response_model=list[PainEntryOut])
async def list_pain_entries(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
    session_id: uuid.UUID | None = Query(default=None),
    timing: PainTiming | None = Query(default=None),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
) -> list[PainEntryOut]:
    """List pain entries, scoped by role and care links."""
    stmt = select(PainEntry)

    if user.role == Role.PATIENT:
        if patient_id is not None and patient_id != user.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access other patients")
        stmt = stmt.where(PainEntry.patient_id == user.id)
    elif user.role == Role.ADMIN:
        if patient_id is not None:
            stmt = stmt.where(PainEntry.patient_id == patient_id)
    else:  # clinician / caregiver / self_user — active links only
        linked = linked_patient_ids(user.id)
        if patient_id is not None:
            stmt = stmt.where(PainEntry.patient_id == patient_id).where(
                PainEntry.patient_id.in_(linked)
            )
        else:
            stmt = stmt.where(PainEntry.patient_id.in_(linked))

    if session_id is not None:
        stmt = stmt.where(PainEntry.session_id == session_id)
    if timing is not None:
        stmt = stmt.where(PainEntry.timing == timing)
    if from_dt is not None:
        stmt = stmt.where(PainEntry.created_at >= from_dt)
    if to_dt is not None:
        stmt = stmt.where(PainEntry.created_at <= to_dt)

    stmt = stmt.order_by(PainEntry.created_at.desc())
    result = await db.execute(stmt)
    return [PainEntryOut.model_validate(e) for e in result.scalars().all()]
