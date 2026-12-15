"""Clinician-facing aggregate endpoints (Phase 7 — batched overview)."""

from datetime import timedelta

from fastapi import APIRouter, HTTPException, status
from sqlalchemy import case, func, select

from app.deps import CurrentUser, DbDep, active_link_criteria
from app.models import (
    Alert,
    CareLink,
    DosageRequest,
    DosageRequestStatus,
    Role,
    Session,
    SessionRep,
    User,
    utcnow,
)
from app.schemas import ClinicianDigestOut, ClinicianDigestPatient

router = APIRouter(prefix="/clinician", tags=["clinician"])

DIGEST_WINDOW_DAYS = 7


@router.get("/digest", response_model=ClinicianDigestOut)
async def clinician_digest(user: CurrentUser, db: DbDep) -> ClinicianDigestOut:
    """Per-patient digest for every patient linked to the calling clinician.

    One row per linked patient (patients with no activity still appear, with
    zeroed counts). ``sessions_last_7d`` counts sessions started in the last
    7 days; ``last_session_at`` is the most recent session overall;
    ``mean_quality_last_7d`` averages ``session_rep.quality_score`` over the
    window (NULL when the patient has no scored reps);
    ``pending_dosage_requests``/``open_alerts`` count pending dosage requests
    and unacknowledged alerts. ``name`` carries the patient's email — the
    users table has no separate display-name column.

    Aggregated with grouped queries — no per-patient round trips.
    """
    if user.role != Role.CLINICIAN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only clinicians have a digest")

    patients = (
        (
            await db.execute(
                select(User)
                .join(CareLink, CareLink.patient_id == User.id)
                .where(CareLink.linked_user_id == user.id, *active_link_criteria())
                .order_by(User.email)
            )
        )
        .scalars()
        .all()
    )
    if not patients:
        return ClinicianDigestOut(patients=[])
    patient_ids = [p.id for p in patients]
    cutoff = utcnow() - timedelta(days=DIGEST_WINDOW_DAYS)

    session_rows = (
        await db.execute(
            select(
                Session.patient_id,
                func.sum(case((Session.started_at >= cutoff, 1), else_=0)).label(
                    "sessions_last_7d"
                ),
                func.max(Session.started_at).label("last_session_at"),
            )
            .where(Session.patient_id.in_(patient_ids))
            .group_by(Session.patient_id)
        )
    ).all()
    sessions_by_patient = {
        row.patient_id: (int(row.sessions_last_7d), row.last_session_at) for row in session_rows
    }

    quality_rows = (
        await db.execute(
            select(
                Session.patient_id,
                func.avg(SessionRep.quality_score).label("mean_quality"),
            )
            .join(SessionRep, SessionRep.session_id == Session.id)
            .where(Session.patient_id.in_(patient_ids), Session.started_at >= cutoff)
            .group_by(Session.patient_id)
        )
    ).all()
    quality_by_patient = {row.patient_id: row.mean_quality for row in quality_rows}

    request_rows = (
        await db.execute(
            select(DosageRequest.patient_id, func.count().label("pending"))
            .where(
                DosageRequest.patient_id.in_(patient_ids),
                DosageRequest.status == DosageRequestStatus.PENDING.value,
            )
            .group_by(DosageRequest.patient_id)
        )
    ).all()
    requests_by_patient = {row.patient_id: int(row.pending) for row in request_rows}

    alert_rows = (
        await db.execute(
            select(Alert.patient_id, func.count().label("open_alerts"))
            .where(Alert.patient_id.in_(patient_ids), Alert.acknowledged_at.is_(None))
            .group_by(Alert.patient_id)
        )
    ).all()
    alerts_by_patient = {row.patient_id: int(row.open_alerts) for row in alert_rows}

    return ClinicianDigestOut(
        patients=[
            ClinicianDigestPatient(
                patient_id=patient.id,
                name=patient.email,
                sessions_last_7d=sessions_by_patient.get(patient.id, (0, None))[0],
                mean_quality_last_7d=quality_by_patient.get(patient.id),
                pending_dosage_requests=requests_by_patient.get(patient.id, 0),
                open_alerts=alerts_by_patient.get(patient.id, 0),
                last_session_at=sessions_by_patient.get(patient.id, (0, None))[1],
            )
            for patient in patients
        ]
    )
