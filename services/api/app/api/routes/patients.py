"""Patient listing / detail / profile endpoints."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select

from app.deps import (
    CurrentUser,
    DbDep,
    active_link_criteria,
    get_linked_patient_or_403,
)
from app.models import CareLink, FormEvent, PatientProfile, Role, User
from app.schemas import (
    FaultTrendItem,
    FaultTrendsOut,
    PatientOut,
    PatientProfileOut,
    PatientProfilePatch,
)

router = APIRouter(prefix="/patients", tags=["patients"])


async def _patient_out(db: DbDep, patient: User) -> PatientOut:
    result = await db.execute(select(PatientProfile).where(PatientProfile.user_id == patient.id))
    profile_row = result.scalar_one_or_none()
    return PatientOut(
        id=patient.id,
        email=patient.email,
        phone=patient.phone,
        preferred_language=patient.preferred_language,
        created_at=patient.created_at,
        profile=PatientProfileOut.model_validate(profile_row) if profile_row else None,
    )


@router.get("", response_model=list[PatientOut])
async def list_patients(user: CurrentUser, db: DbDep) -> list[PatientOut]:
    """List patients visible to the caller.

    - clinician/caregiver: only patients they are linked to via ``care_links``
    - admin: all patients
    - patient/self_user: 403 (use ``GET /auth/me``)
    """
    if user.role in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Use /auth/me")

    if user.role == Role.ADMIN:
        result = await db.execute(select(User).where(User.role == Role.PATIENT))
        patients = result.scalars().all()
    else:
        result = await db.execute(
            select(User)
            .join(CareLink, CareLink.patient_id == User.id)
            .where(CareLink.linked_user_id == user.id, *active_link_criteria())
        )
        patients = result.scalars().all()

    return [await _patient_out(db, p) for p in patients]


@router.get("/{patient_id}", response_model=PatientOut)
async def get_patient(
    user: CurrentUser,
    db: DbDep,
    patient_id: Annotated[uuid.UUID, Depends(get_linked_patient_or_403)],
) -> PatientOut:
    """Fetch one patient — self (patient or self_user, whose account IS the
    patient record), linked clinician/caregiver, or admin."""
    patient = await db.get(User, patient_id)
    if patient is None or patient.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Patient not found")
    return await _patient_out(db, patient)


@router.patch("/{patient_id}/profile", response_model=PatientOut)
async def patch_patient_profile(
    body: PatientProfilePatch,
    user: CurrentUser,
    db: DbDep,
    patient_id: Annotated[uuid.UUID, Depends(get_linked_patient_or_403)],
) -> PatientOut:
    """Update a patient's profile — the patient themself or a linked clinician.

    Caregivers are read-only and get 403.
    """
    if user.role == Role.CAREGIVER:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Caregivers are read-only")
    patient = await db.get(User, patient_id)
    if patient is None or patient.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Patient not found")

    result = await db.execute(select(PatientProfile).where(PatientProfile.user_id == patient.id))
    profile = result.scalar_one_or_none()
    if profile is None:
        profile = PatientProfile(user_id=patient.id)
        db.add(profile)
    if body.surgery_type is not None:
        profile.surgery_type = body.surgery_type
    if body.surgery_date is not None:
        profile.surgery_date = body.surgery_date
    if body.notes is not None:
        profile.notes = body.notes
    await db.commit()
    return await _patient_out(db, patient)


@router.get("/{patient_id}/fault-trends", response_model=FaultTrendsOut)
async def patient_fault_trends(
    user: CurrentUser,
    db: DbDep,
    patient_id: Annotated[uuid.UUID, Depends(get_linked_patient_or_403)],
    days: int = Query(default=30, ge=1, le=365),
) -> FaultTrendsOut:
    """Aggregated form-fault trends over the last ``days`` days, grouped by
    exercise + fault key + severity — the data behind the clinician
    dashboard's fault-trends widget.

    The window is on ``form_event.created_at`` (server ingest time);
    ``occurred_at_ms`` is a relative device clock and cannot be windowed.
    """
    cutoff = datetime.now(UTC) - timedelta(days=days)
    result = await db.execute(
        select(
            FormEvent.exercise_id,
            FormEvent.fault_key,
            FormEvent.severity,
            func.count().label("fault_count"),
            func.count(func.distinct(FormEvent.session_id)).label("sessions_affected"),
            func.max(FormEvent.created_at).label("last_occurred_at"),
        )
        .where(FormEvent.patient_id == patient_id, FormEvent.created_at >= cutoff)
        .group_by(FormEvent.exercise_id, FormEvent.fault_key, FormEvent.severity)
        .order_by(func.count().desc(), func.max(FormEvent.created_at).desc())
    )
    return FaultTrendsOut(
        items=[
            FaultTrendItem(
                exercise_id=row.exercise_id,
                fault_key=row.fault_key,
                severity=row.severity,
                count=row.fault_count,
                sessions_affected=row.sessions_affected,
                last_occurred_at=row.last_occurred_at,
            )
            for row in result.all()
        ]
    )
