"""FastAPI dependencies — authentication and role/relationship checks.

Authorization model (spec): ``care_links`` is THE basis — a clinician or
caregiver may only act on patients they are linked to. Patients act on
their own data only. Admins bypass link checks. Caregivers are read-only:
they may read linked patients' data but never write on a patient's behalf.
"""

import uuid
from collections.abc import Awaitable, Callable
from typing import Annotated

import jwt
from fastapi import Depends, HTTPException, Path, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import Select, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from app.db import get_db
from app.models import CareLink, Role, User, utcnow
from app.security import decode_token

_bearer = HTTPBearer(auto_error=False)

DbDep = Annotated[AsyncSession, Depends(get_db)]


async def get_current_user(
    db: DbDep,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
) -> User:
    """Resolve the Bearer access token to a :class:`User`, else 401."""
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Not authenticated")
    try:
        payload = decode_token(credentials.credentials)
        if payload.get("type") != "access":
            raise jwt.InvalidTokenError("wrong token type")
        user_id = uuid.UUID(str(payload["sub"]))
    except (jwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid token") from None

    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="User no longer exists")
    return user


CurrentUser = Annotated[User, Depends(get_current_user)]


def require_role(*roles: Role) -> Callable[[CurrentUser], Awaitable[User]]:
    """Dependency factory: require the caller to hold one of ``roles``."""

    async def checker(user: CurrentUser) -> User:
        if user.role not in roles:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                detail=f"Requires role: {', '.join(r.value for r in roles)}",
            )
        return user

    return checker


def active_link_criteria() -> tuple[ColumnElement[bool], ...]:
    """WHERE clauses selecting only *active* care links — not revoked and
    not expired (``expires_at`` NULL or in the future)."""
    return (
        CareLink.revoked_at.is_(None),
        or_(CareLink.expires_at.is_(None), CareLink.expires_at > utcnow()),
    )


def linked_patient_ids(user_id: uuid.UUID) -> Select[tuple[uuid.UUID]]:
    """Subquery: patient ids the user has an ACTIVE care link to."""
    return select(CareLink.patient_id).where(
        CareLink.linked_user_id == user_id, *active_link_criteria()
    )


async def is_linked(db: AsyncSession, patient_id: uuid.UUID, user_id: uuid.UUID) -> bool:
    """True when ``user_id`` has an active (unrevoked, unexpired) care link
    to ``patient_id``."""
    result = await db.execute(
        select(CareLink.id).where(
            CareLink.patient_id == patient_id,
            CareLink.linked_user_id == user_id,
            *active_link_criteria(),
        )
    )
    return result.scalar_one_or_none() is not None


async def assert_patient_access(db: AsyncSession, user: User, patient_id: uuid.UUID) -> None:
    """Raise 403 unless ``user`` may touch ``patient_id``'s data.

    - patient/self_user: only their own id (a ``self_user`` account IS the
      patient record — ``self_user.id == patient_id``, no care links)
    - clinician/caregiver: must have a care link to the patient
    - admin: always allowed
    """
    if user.role == Role.ADMIN:
        return
    if user.role in (Role.PATIENT, Role.SELF_USER):
        if user.id == patient_id:
            return
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access other patients")
    if await is_linked(db, patient_id, user.id):
        return
    raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")


async def get_linked_patient_or_403(
    db: DbDep,
    user: CurrentUser,
    patient_id: Annotated[uuid.UUID, Path()],
) -> uuid.UUID:
    """Path dependency: resolve ``{patient_id}`` only when the caller may
    access that patient's data (self / linked / admin), else 403."""
    await assert_patient_access(db, user, patient_id)
    return patient_id
