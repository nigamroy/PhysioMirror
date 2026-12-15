"""Session notes — clinician annotations on an exercise session.

A linked clinician (or admin) writes notes; the linked clinician, admin, and
the patient themself can read them — this is a research prototype, so notes
are transparent to the subject. Caregivers get 403 on every note endpoint.
"""

import uuid

from fastapi import APIRouter, HTTPException, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.deps import CurrentUser, DbDep, is_linked
from app.models import Role, Session, SessionNote, User
from app.schemas import SessionNoteCreate, SessionNoteOut

# Mounted alongside the sessions router (same prefix, no conflicts — note
# routes live under /sessions/{id}/notes).
router = APIRouter(prefix="/sessions", tags=["session-notes"])
# Top-level /notes only for DELETE /notes/{note_id}.
notes_router = APIRouter(prefix="/notes", tags=["session-notes"])


def _note_out(note: SessionNote, author_email: str | None) -> SessionNoteOut:
    return SessionNoteOut(
        id=note.id,
        session_id=note.session_id,
        author_id=note.author_id,
        author_name=author_email,
        body=note.body,
        created_at=note.created_at,
    )


async def _note_by_client_request_id(
    db: AsyncSession, client_request_id: str
) -> SessionNote | None:
    result = await db.execute(
        select(SessionNote).where(SessionNote.client_request_id == client_request_id)
    )
    return result.scalar_one_or_none()


async def _dedupe_out(
    db: AsyncSession, existing: SessionNote, session_id: uuid.UUID, response: Response
) -> SessionNoteOut:
    """Serialize a dedupe-hit row. The idempotency key is globally unique, so
    a hit on a different session means a bad/guessed key → 409."""
    if existing.session_id != session_id:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="client_request_id already used")
    author_email = None
    if existing.author_id is not None:
        author = await db.get(User, existing.author_id)
        author_email = author.email if author is not None else None
    # 200 (not 201) signals "already existed" — the outbox accepts any 2xx.
    response.status_code = status.HTTP_200_OK
    return _note_out(existing, author_email)


@router.post(
    "/{session_id}/notes",
    response_model=SessionNoteOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_session_note(
    session_id: uuid.UUID,
    body: SessionNoteCreate,
    user: CurrentUser,
    db: DbDep,
    response: Response,
) -> SessionNoteOut:
    """Annotate a session — the linked clinician or admin only.

    Idempotency: ``client_request_id`` is unique; a retry returns the
    original note with 200 instead of creating a duplicate.
    """
    session = await db.get(Session, session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    if user.role == Role.CLINICIAN:
        if not await is_linked(db, session.patient_id, user.id):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")
    elif user.role != Role.ADMIN:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Only linked clinicians may annotate sessions"
        )

    if body.client_request_id is not None:
        existing = await _note_by_client_request_id(db, body.client_request_id)
        if existing is not None:
            return await _dedupe_out(db, existing, session_id, response)

    note = SessionNote(
        session_id=session_id,
        author_id=user.id,
        body=body.body,
        client_request_id=body.client_request_id,
    )
    try:
        db.add(note)
        await db.commit()
    except IntegrityError:
        # Lost a concurrent-insert race on the client_request_id unique
        # index → the other transaction's row is the canonical one.
        await db.rollback()
        if body.client_request_id is None:
            raise
        existing = await _note_by_client_request_id(db, body.client_request_id)
        if existing is None:
            raise  # a different constraint tripped — not a dedupe race
        return await _dedupe_out(db, existing, session_id, response)
    await db.refresh(note)
    return _note_out(note, user.email)


@router.get("/{session_id}/notes", response_model=list[SessionNoteOut])
async def list_session_notes(
    session_id: uuid.UUID, user: CurrentUser, db: DbDep
) -> list[SessionNoteOut]:
    """List a session's notes — the session's patient, the linked clinician,
    or admin. Caregivers are excluded (403)."""
    session = await db.get(Session, session_id)
    if session is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Session not found")
    if user.role == Role.CAREGIVER:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Caregivers cannot read notes")
    if user.role in (Role.PATIENT, Role.SELF_USER):
        if session.patient_id != user.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access other patients")
    elif user.role == Role.CLINICIAN:
        if not await is_linked(db, session.patient_id, user.id):
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")
    elif user.role != Role.ADMIN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access notes")

    result = await db.execute(
        select(SessionNote, User.email)
        .outerjoin(User, SessionNote.author_id == User.id)
        .where(SessionNote.session_id == session_id)
        .order_by(SessionNote.created_at)
    )
    return [_note_out(note, email) for note, email in result.all()]


@notes_router.delete("/{note_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_session_note(note_id: uuid.UUID, user: CurrentUser, db: DbDep) -> None:
    """Delete a note — its author or an admin only."""
    note = await db.get(SessionNote, note_id)
    if note is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Note not found")
    if user.role != Role.ADMIN and note.author_id != user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only the author or an admin")
    await db.delete(note)
    await db.commit()
