"""Nudges — clinician→patient in-app encouragement / check-in messages.

A linked clinician (or admin) sends nudges; the patient reads and marks them
read. Caregivers can neither send nor read nudges (403 on every endpoint).
"""

import uuid

from fastapi import APIRouter, HTTPException, Query, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import CurrentUser, DbDep, is_linked
from app.models import Nudge, Role, User, utcnow
from app.schemas import NudgeCreate, NudgeOut

# Patient inbox + read-marking.
router = APIRouter(prefix="/nudges", tags=["nudges"])
# Clinician-facing send (mounted under /patients like dosage-requests).
patient_router = APIRouter(prefix="/patients", tags=["nudges"])


def _nudge_out(nudge: Nudge, author_email: str | None) -> NudgeOut:
    return NudgeOut(
        id=nudge.id,
        body=nudge.body,
        kind=nudge.kind,
        author_name=author_email,
        read_at=nudge.read_at,
        created_at=nudge.created_at,
    )


async def _nudge_by_client_request_id(db: AsyncSession, client_request_id: str) -> Nudge | None:
    result = await db.execute(select(Nudge).where(Nudge.client_request_id == client_request_id))
    return result.scalar_one_or_none()


async def _author_email(db: AsyncSession, nudge: Nudge) -> str | None:
    if nudge.author_id is None:
        return None
    author = await db.get(User, nudge.author_id)
    return author.email if author is not None else None


async def _dedupe_out(
    db: AsyncSession, existing: Nudge, patient_id: uuid.UUID, response: Response
) -> NudgeOut:
    """Serialize a dedupe-hit row. The idempotency key is globally unique, so
    a hit on a different patient means a bad/guessed key → 409."""
    if existing.patient_id != patient_id:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="client_request_id already used")
    response.status_code = status.HTTP_200_OK
    return _nudge_out(existing, await _author_email(db, existing))


@patient_router.post(
    "/{patient_id}/nudges",
    response_model=NudgeOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_nudge(
    patient_id: uuid.UUID,
    body: NudgeCreate,
    user: CurrentUser,
    db: DbDep,
    response: Response,
) -> NudgeOut:
    """Send a nudge to a patient — the linked clinician or admin only.

    Idempotency: ``client_request_id`` is unique; a retry returns the
    original nudge with 200 instead of creating a duplicate.
    """
    if user.role == Role.CLINICIAN:
        if not await is_linked(db, patient_id, user.id):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")
    elif user.role != Role.ADMIN:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Only linked clinicians may send nudges"
        )

    patient = await db.get(User, patient_id)
    if patient is None or patient.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Patient not found")

    if body.client_request_id is not None:
        existing = await _nudge_by_client_request_id(db, body.client_request_id)
        if existing is not None:
            return await _dedupe_out(db, existing, patient_id, response)

    nudge = Nudge(
        patient_id=patient_id,
        author_id=user.id,
        body=body.body,
        kind=body.kind,
        client_request_id=body.client_request_id,
    )
    try:
        db.add(nudge)
        await db.commit()
    except IntegrityError:
        # Lost a concurrent-insert race on the client_request_id unique
        # index → the other transaction's row is the canonical one.
        await db.rollback()
        if body.client_request_id is None:
            raise
        existing = await _nudge_by_client_request_id(db, body.client_request_id)
        if existing is None:
            raise  # a different constraint tripped — not a dedupe race
        return await _dedupe_out(db, existing, patient_id, response)
    await db.refresh(nudge)
    return _nudge_out(nudge, user.email)


@router.get("", response_model=list[NudgeOut])
async def list_nudges(
    user: CurrentUser,
    db: DbDep,
    limit: int = Query(default=50, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    unread_only: bool = Query(default=False),
) -> list[NudgeOut]:
    """The calling patient's nudge inbox — newest first. Patients only;
    caregivers and clinicians get 403 (clinicians send, they don't read)."""
    if user.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only patients read their nudges")

    stmt = select(Nudge, User.email).outerjoin(User, Nudge.author_id == User.id)
    stmt = stmt.where(Nudge.patient_id == user.id)
    if unread_only:
        stmt = stmt.where(Nudge.read_at.is_(None))
    stmt = stmt.order_by(Nudge.created_at.desc()).limit(limit).offset(offset)
    result = await db.execute(stmt)
    return [_nudge_out(nudge, email) for nudge, email in result.all()]


@router.post("/{nudge_id}/read", response_model=NudgeOut)
async def mark_nudge_read(nudge_id: uuid.UUID, user: CurrentUser, db: DbDep) -> NudgeOut:
    """Mark one of the caller's own nudges read — idempotent (re-marking a
    read nudge returns it unchanged). Patients only."""
    if user.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only patients read their nudges")
    nudge = await db.get(Nudge, nudge_id)
    if nudge is None or nudge.patient_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Nudge not found")
    if nudge.read_at is None:
        nudge.read_at = utcnow()
        await db.commit()
        await db.refresh(nudge)
    return _nudge_out(nudge, await _author_email(db, nudge))
