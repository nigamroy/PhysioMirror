"""Alerts — role-scoped reads, clinician/caregiver acknowledgement."""

import uuid
from datetime import datetime

from fastapi import APIRouter, HTTPException, Path, Query, status
from sqlalchemy import select

from app.deps import CurrentUser, DbDep, assert_patient_access, linked_patient_ids
from app.models import Alert, Role, utcnow
from app.schemas import AlertOut

router = APIRouter(prefix="/alerts", tags=["alerts"])


@router.get("", response_model=list[AlertOut])
async def list_alerts(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
    unacknowledged_only: bool = Query(default=False),
    from_dt: datetime | None = Query(default=None, alias="from"),
    to_dt: datetime | None = Query(default=None, alias="to"),
) -> list[AlertOut]:
    """List alerts, scoped by role and care links."""
    stmt = select(Alert)

    if user.role in (Role.PATIENT, Role.SELF_USER):
        if patient_id is not None and patient_id != user.id:
            raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Cannot access other patients")
        stmt = stmt.where(Alert.patient_id == user.id)
    elif user.role == Role.ADMIN:
        if patient_id is not None:
            stmt = stmt.where(Alert.patient_id == patient_id)
    else:  # clinician / caregiver — active links only
        linked = linked_patient_ids(user.id)
        if patient_id is not None:
            stmt = stmt.where(Alert.patient_id == patient_id).where(Alert.patient_id.in_(linked))
        else:
            stmt = stmt.where(Alert.patient_id.in_(linked))

    if unacknowledged_only:
        stmt = stmt.where(Alert.acknowledged_at.is_(None))
    if from_dt is not None:
        stmt = stmt.where(Alert.created_at >= from_dt)
    if to_dt is not None:
        stmt = stmt.where(Alert.created_at <= to_dt)

    stmt = stmt.order_by(Alert.created_at.desc())
    result = await db.execute(stmt)
    return [AlertOut.model_validate(a) for a in result.scalars().all()]


@router.post("/{alert_id}/acknowledge", response_model=AlertOut)
async def acknowledge_alert(
    user: CurrentUser,
    db: DbDep,
    alert_id: uuid.UUID = Path(),
) -> AlertOut:
    """Acknowledge an alert — linked clinician/caregiver (or admin) only."""
    if user.role in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Patients cannot acknowledge alerts")
    alert = await db.get(Alert, alert_id)
    if alert is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Alert not found")
    await assert_patient_access(db, user, alert.patient_id)

    alert.acknowledged_by = user.id
    alert.acknowledged_at = utcnow()
    await db.commit()
    return AlertOut.model_validate(alert)
