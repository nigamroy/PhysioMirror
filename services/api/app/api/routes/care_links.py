"""Care-link management — the authorization basis of the whole API."""

import uuid
from datetime import UTC

from fastapi import APIRouter, HTTPException, Path, status
from sqlalchemy import select

from app.deps import CurrentUser, DbDep, assert_patient_access
from app.models import (
    CARE_LINK_DEFAULT_PERMISSIONS,
    CareLink,
    CareLinkRole,
    Role,
    User,
    utcnow,
)
from app.schemas import CareLinkCreate, CareLinkOut

router = APIRouter(prefix="/care-links", tags=["care-links"])

_LINK_ROLE_TO_USER_ROLE = {
    CareLinkRole.CLINICIAN: Role.CLINICIAN,
    CareLinkRole.CAREGIVER: Role.CAREGIVER,
}


def _link_is_active(link: CareLink) -> bool:
    """A link grants access only while unrevoked and unexpired."""
    if link.revoked_at is not None:
        return False
    expires = link.expires_at
    if expires is not None:
        # SQLite round-trips datetimes naive — normalize before comparing.
        if expires.tzinfo is None:
            expires = expires.replace(tzinfo=UTC)
        if expires <= utcnow():
            return False
    return True


@router.get("", response_model=list[CareLinkOut])
async def list_care_links(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = None,
) -> list[CareLinkOut]:
    """List care links. Patients see their own; clinicians/caregivers their
    own links; admins see everything (optionally filtered by patient)."""
    stmt = select(CareLink)
    if user.role == Role.PATIENT:
        stmt = stmt.where(CareLink.patient_id == user.id)
    elif user.role == Role.ADMIN:
        if patient_id is not None:
            await assert_patient_access(db, user, patient_id)
            stmt = stmt.where(CareLink.patient_id == patient_id)
    else:  # clinician / caregiver — only links where they are the linked user
        if patient_id is not None:
            await assert_patient_access(db, user, patient_id)
            stmt = stmt.where(CareLink.patient_id == patient_id)
        stmt = stmt.where(CareLink.linked_user_id == user.id)
    result = await db.execute(stmt)
    return [CareLinkOut.model_validate(row) for row in result.scalars().all()]


@router.post("", response_model=CareLinkOut, status_code=status.HTTP_201_CREATED)
async def create_care_link(body: CareLinkCreate, user: CurrentUser, db: DbDep) -> CareLinkOut:
    """Link a clinician/caregiver to a patient.

    Allowed for: the patient themself, clinicians, and admins. Caregivers are
    read-only and cannot create links.
    """
    if user.role == Role.CAREGIVER:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Caregivers are read-only")
    await assert_patient_access(db, user, body.patient_id)

    patient = await db.get(User, body.patient_id)
    if patient is None or patient.role != Role.PATIENT:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Patient not found")

    result = await db.execute(select(User).where(User.email == body.linked_user_email.lower()))
    linked_user = result.scalar_one_or_none()
    if linked_user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Linked user not found")
    expected_role = _LINK_ROLE_TO_USER_ROLE[body.role]
    if linked_user.role != expected_role:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"Link role '{body.role.value}' requires a user with role "
            f"'{expected_role.value}'",
        )

    link_result = await db.execute(
        select(CareLink).where(
            CareLink.patient_id == body.patient_id,
            CareLink.linked_user_id == linked_user.id,
        )
    )
    existing = link_result.scalar_one_or_none()
    if existing is not None:
        if _link_is_active(existing):
            raise HTTPException(status.HTTP_409_CONFLICT, detail="Care link already exists")
        # Re-granting a revoked/expired link revives the same row (the
        # patient_id + linked_user_id pair is unique).
        existing.relationship = body.relationship
        existing.role = body.role
        existing.permissions = body.permissions or CARE_LINK_DEFAULT_PERMISSIONS[body.role]
        existing.granted_by = user.id
        existing.expires_at = body.expires_at
        existing.revoked_at = None
        await db.commit()
        await db.refresh(existing)
        return CareLinkOut.model_validate(existing)

    link = CareLink(
        patient_id=body.patient_id,
        linked_user_id=linked_user.id,
        relationship=body.relationship,
        role=body.role,
        permissions=body.permissions or CARE_LINK_DEFAULT_PERMISSIONS[body.role],
        granted_by=user.id,
        expires_at=body.expires_at,
    )
    db.add(link)
    await db.commit()
    await db.refresh(link)
    return CareLinkOut.model_validate(link)


@router.post("/{link_id}/revoke", response_model=CareLinkOut)
async def revoke_care_link(
    user: CurrentUser,
    db: DbDep,
    link_id: uuid.UUID = Path(),
) -> CareLinkOut:
    """Revoke a link — the patient, the linked user themself, or an admin.

    Unlike DELETE (which removes the row), revocation is audit-preserving:
    the row stays with ``revoked_at`` set and immediately stops granting
    access everywhere ``is_linked``/``linked_patient_ids`` are consulted.
    Revoking an already-revoked link is a no-op that returns the row."""
    link = await db.get(CareLink, link_id)
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Care link not found")
    allowed = (
        user.role == Role.ADMIN or link.patient_id == user.id or link.linked_user_id == user.id
    )
    if not allowed:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not part of this care link")
    if link.revoked_at is None:
        link.revoked_at = utcnow()
        await db.commit()
        await db.refresh(link)
    return CareLinkOut.model_validate(link)


@router.delete("/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_care_link(
    user: CurrentUser,
    db: DbDep,
    link_id: uuid.UUID = Path(),
) -> None:
    """Remove a link — the patient, the linked user themself, or an admin."""
    link = await db.get(CareLink, link_id)
    if link is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Care link not found")
    allowed = (
        user.role == Role.ADMIN or link.patient_id == user.id or link.linked_user_id == user.id
    )
    if not allowed:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not part of this care link")
    await db.delete(link)
    await db.commit()
