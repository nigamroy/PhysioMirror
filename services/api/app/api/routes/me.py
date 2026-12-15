"""Account self-service: data export and hard delete (DPDP-style erasure).

Cascade choices for ``DELETE /me`` (all on the ``users.id`` FK):
- patient → wipes their profile, care links, plans + items, sessions + rep
  results + session notes, pain entries, alerts, consents, refresh tokens,
  nudges, and Phase 5 telemetry (``form_event``, ``session_rep``,
  ``plan_change`` as subject, ``session_recording``) (``CASCADE``).
- caregiver → removes their ``care_links`` rows, consents, refresh tokens;
  ``alerts.acknowledged_by`` is set to NULL (patient data kept).
- clinician → profile + links removed; ``plans.clinician_id``,
  ``alerts.acknowledged_by``, ``session_note.author_id`` and
  ``nudge.author_id`` are set to NULL so patient history survives.
- admin → same rules; nothing outside their own account is touched.
"""

import uuid
from typing import Any

from fastapi import APIRouter, status
from sqlalchemy import or_, select
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbDep
from app.models import (
    Alert,
    CareLink,
    ClinicianProfile,
    Consent,
    DosageRequest,
    FormEvent,
    Nudge,
    PainEntry,
    PatientProfile,
    Plan,
    PlanChange,
    Role,
    Session,
    SessionNote,
    SessionRecording,
    SessionRep,
)

router = APIRouter(prefix="/me", tags=["account"])


def _row_dump(obj: Any) -> dict[str, Any]:
    """Serialize a model row to plain JSON-safe data."""
    out: dict[str, Any] = {}
    for col in obj.__table__.columns:
        value = getattr(obj, col.name)
        if hasattr(value, "isoformat"):
            value = value.isoformat()
        elif isinstance(value, (uuid.UUID, bytes)):
            value = str(value)
        out[col.name] = value
    return out


@router.get("/export")
async def export_me(user: CurrentUser, db: DbDep) -> dict[str, Any]:
    """Full JSON dump of the caller's own data."""
    data: dict[str, Any] = {"user": _row_dump(user)}

    profile_model = (
        PatientProfile if user.role in (Role.PATIENT, Role.SELF_USER) else ClinicianProfile
    )
    profile = (
        await db.execute(select(profile_model).where(profile_model.user_id == user.id))
    ).scalar_one_or_none()
    if profile is not None:
        data["profile"] = _row_dump(profile)

    links_as_patient = (
        (await db.execute(select(CareLink).where(CareLink.patient_id == user.id))).scalars().all()
    )
    links_as_linked = (
        (await db.execute(select(CareLink).where(CareLink.linked_user_id == user.id)))
        .scalars()
        .all()
    )
    data["care_links"] = {
        "as_patient": [_row_dump(lnk) for lnk in links_as_patient],
        "as_linked_user": [_row_dump(lnk) for lnk in links_as_linked],
    }

    consents = (
        (
            await db.execute(
                select(Consent).where(Consent.user_id == user.id).order_by(Consent.timestamp)
            )
        )
        .scalars()
        .all()
    )
    data["consents"] = [_row_dump(c) for c in consents]

    if user.role in (Role.PATIENT, Role.SELF_USER):
        plans = (
            (
                await db.execute(
                    select(Plan).options(selectinload(Plan.items)).where(Plan.patient_id == user.id)
                )
            )
            .scalars()
            .all()
        )
        data["plans"] = [{**_row_dump(p), "items": [_row_dump(i) for i in p.items]} for p in plans]

        sessions = (
            (
                await db.execute(
                    select(Session)
                    .options(selectinload(Session.rep_results))
                    .where(Session.patient_id == user.id)
                )
            )
            .scalars()
            .all()
        )
        data["sessions"] = [
            {**_row_dump(s), "rep_results": [_row_dump(r) for r in s.rep_results]} for s in sessions
        ]

        pain = (
            (await db.execute(select(PainEntry).where(PainEntry.patient_id == user.id)))
            .scalars()
            .all()
        )
        data["pain_entries"] = [_row_dump(e) for e in pain]

        dosage_requests = (
            (await db.execute(select(DosageRequest).where(DosageRequest.patient_id == user.id)))
            .scalars()
            .all()
        )
        data["dosage_requests"] = [_row_dump(r) for r in dosage_requests]

        alerts = (
            (await db.execute(select(Alert).where(Alert.patient_id == user.id))).scalars().all()
        )
        data["alerts"] = [_row_dump(a) for a in alerts]

        # Phase 5 telemetry (see migration feed3e68ceb1).
        form_events = (
            (await db.execute(select(FormEvent).where(FormEvent.patient_id == user.id)))
            .scalars()
            .all()
        )
        data["form_events"] = [_row_dump(e) for e in form_events]

        session_reps = (
            (await db.execute(select(SessionRep).where(SessionRep.patient_id == user.id)))
            .scalars()
            .all()
        )
        data["session_reps"] = [_row_dump(r) for r in session_reps]

        recordings = (
            (
                await db.execute(
                    select(SessionRecording).where(SessionRecording.patient_id == user.id)
                )
            )
            .scalars()
            .all()
        )
        # Metadata only — ``payload`` is raw landmark JSON (up to the 8 MiB
        # upload cap per recording), far larger than anything else the export
        # embeds. It stays retrievable via GET /sessions/{id}/recording;
        # ``payload_included`` records that choice in the export.
        data["session_recordings"] = [
            {
                **{k: v for k, v in _row_dump(r).items() if k != "payload"},
                "payload_included": False,
            }
            for r in recordings
        ]

        # Clinician annotations on the patient's sessions (transparent to the
        # subject — session_note rows join through sessions.patient_id).
        notes = (
            (
                await db.execute(
                    select(SessionNote)
                    .join(Session, SessionNote.session_id == Session.id)
                    .where(Session.patient_id == user.id)
                )
            )
            .scalars()
            .all()
        )
        data["session_notes"] = [_row_dump(n) for n in notes]

        # The patient's nudge inbox.
        nudges = (
            (await db.execute(select(Nudge).where(Nudge.patient_id == user.id))).scalars().all()
        )
        data["nudges"] = [_row_dump(n) for n in nudges]
    else:
        # Non-patient roles: include data they authored/acknowledged.
        authored_plans = (
            (
                await db.execute(
                    select(Plan)
                    .options(selectinload(Plan.items))
                    .where(Plan.clinician_id == user.id)
                )
            )
            .scalars()
            .all()
        )
        if authored_plans:
            data["plans_authored"] = [
                {**_row_dump(p), "items": [_row_dump(i) for i in p.items]} for p in authored_plans
            ]

        # Requests the caller filed (caregiver) — patients see the same rows
        # above as the subject instead.
        requested = (
            (await db.execute(select(DosageRequest).where(DosageRequest.requested_by == user.id)))
            .scalars()
            .all()
        )
        if requested:
            data["dosage_requests_requested"] = [_row_dump(r) for r in requested]

        # Session notes / nudges the caller authored (clinician) — patients
        # see the same rows above as the subject instead.
        authored_notes = (
            (await db.execute(select(SessionNote).where(SessionNote.author_id == user.id)))
            .scalars()
            .all()
        )
        if authored_notes:
            data["session_notes_authored"] = [_row_dump(n) for n in authored_notes]

        authored_nudges = (
            (await db.execute(select(Nudge).where(Nudge.author_id == user.id))).scalars().all()
        )
        if authored_nudges:
            data["nudges_authored"] = [_row_dump(n) for n in authored_nudges]

    # Plan-change audit rows where the caller is the subject (patient_id) or
    # the actor — for patients this is their plan history, for clinicians the
    # changes they authored.
    plan_changes = (
        (
            await db.execute(
                select(PlanChange)
                .where(or_(PlanChange.patient_id == user.id, PlanChange.actor_id == user.id))
                .order_by(PlanChange.created_at)
            )
        )
        .scalars()
        .all()
    )
    data["plan_changes"] = [_row_dump(c) for c in plan_changes]

    return data


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
async def delete_me(user: CurrentUser, db: DbDep) -> None:
    """Hard-delete the caller's account and owned data (see module docstring
    for cascade choices)."""
    await db.delete(user)
    await db.commit()
