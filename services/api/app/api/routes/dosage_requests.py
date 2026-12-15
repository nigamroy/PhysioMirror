"""Dosage-change requests (Phase 7, plan D4).

Caregivers are logistics-only: they can never mutate plan dosage directly, so
a dosage change is a queued request the linked clinician approves or rejects.
Approving applies the whitelisted field changes onto the plan item and writes
a ``plan_change`` audit row (``change_type='dosage_request_approve'``) — all
in one transaction.
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Query, status
from sqlalchemy import select

from app.api.routes.plans import _record_plan_change
from app.deps import (
    CurrentUser,
    DbDep,
    get_linked_patient_or_403,
    is_linked,
    linked_patient_ids,
)
from app.models import (
    DosageRequest,
    DosageRequestStatus,
    Plan,
    PlanItem,
    Role,
    utcnow,
)
from app.schemas import DosageRequestCreate, DosageRequestOut, DosageRequestResolve

# Clinician-facing queue + resolve.
router = APIRouter(prefix="/dosage-requests", tags=["dosage-requests"])
# Patient-scoped create/list (mounted under /patients like fault-trends).
patient_router = APIRouter(prefix="/patients", tags=["dosage-requests"])


@patient_router.post(
    "/{patient_id}/dosage-requests",
    response_model=DosageRequestOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_dosage_request(
    body: DosageRequestCreate,
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID = Path(),
) -> DosageRequestOut:
    """Queue a dosage change — LINKED CAREGIVER only (D4).

    ``plan_item_id`` must belong to a plan of ``{patient_id}``;
    ``field_changes`` is validated by the schema (whitelisted keys, bounded
    values).
    """
    if user.role != Role.CAREGIVER:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Only caregivers may request dosage changes",
        )
    if not await is_linked(db, patient_id, user.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")

    result = await db.execute(
        select(PlanItem)
        .join(Plan, PlanItem.plan_id == Plan.id)
        .where(PlanItem.id == body.plan_item_id, Plan.patient_id == patient_id)
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan item not found")

    # Outbox idempotency: a retried POST with the same client_request_id
    # returns the original row instead of queuing a duplicate.
    if body.client_request_id is not None:
        existing = (
            (
                await db.execute(
                    select(DosageRequest).where(
                        DosageRequest.patient_id == patient_id,
                        DosageRequest.client_request_id == body.client_request_id,
                    )
                )
            )
            .scalars()
            .first()
        )
        if existing is not None:
            return DosageRequestOut.model_validate(existing)

    request = DosageRequest(
        patient_id=patient_id,
        plan_item_id=body.plan_item_id,
        requested_by=user.id,
        field_changes=body.field_changes,
        note=body.note,
        client_request_id=body.client_request_id,
    )
    db.add(request)
    await db.commit()
    await db.refresh(request)
    return DosageRequestOut.model_validate(request)


@patient_router.get("/{patient_id}/dosage-requests", response_model=list[DosageRequestOut])
async def list_patient_dosage_requests(
    user: CurrentUser,
    db: DbDep,
    patient_id: Annotated[uuid.UUID, Depends(get_linked_patient_or_403)],
) -> list[DosageRequestOut]:
    """A patient's dosage requests, newest first — the patient themself, a
    linked clinician/caregiver, or admin."""
    result = await db.execute(
        select(DosageRequest)
        .where(DosageRequest.patient_id == patient_id)
        .order_by(DosageRequest.created_at.desc())
    )
    return [DosageRequestOut.model_validate(r) for r in result.scalars().all()]


@router.get("", response_model=list[DosageRequestOut])
async def clinician_dosage_queue(
    user: CurrentUser,
    db: DbDep,
    status_filter: DosageRequestStatus = Query(default=DosageRequestStatus.PENDING, alias="status"),
) -> list[DosageRequestOut]:
    """The calling clinician's request queue — requests across all patients
    linked to them via ``care_links``, newest first. Clinician only."""
    if user.role != Role.CLINICIAN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only clinicians have a dosage queue")
    linked = linked_patient_ids(user.id)
    result = await db.execute(
        select(DosageRequest)
        .where(
            DosageRequest.patient_id.in_(linked),
            DosageRequest.status == status_filter.value,
        )
        .order_by(DosageRequest.created_at.desc())
    )
    return [DosageRequestOut.model_validate(r) for r in result.scalars().all()]


@router.post("/{request_id}/resolve", response_model=DosageRequestOut)
async def resolve_dosage_request(
    body: DosageRequestResolve,
    user: CurrentUser,
    db: DbDep,
    request_id: uuid.UUID = Path(),
) -> DosageRequestOut:
    """Approve or reject a pending request — clinician linked to the patient.

    Approve applies ``field_changes`` onto the plan item (scalars assigned,
    ``parameter_overrides`` merged) and writes a ``plan_change`` audit row in
    the same transaction. Reject flips status only. Re-resolving → 409.
    """
    if user.role != Role.CLINICIAN:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, detail="Only clinicians resolve dosage requests"
        )
    request = await db.get(DosageRequest, request_id)
    if request is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Dosage request not found")
    if not await is_linked(db, request.patient_id, user.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")
    if request.status != DosageRequestStatus.PENDING:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Dosage request already resolved")

    request.resolved_by = user.id
    request.resolved_at = utcnow()

    if body.action == "approve":
        request.status = DosageRequestStatus.APPROVED
        # The request row CASCADEs with its plan item, so the item must
        # still exist; the get is defensive against a raced delete.
        plan_item = await db.get(PlanItem, request.plan_item_id)
        if plan_item is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan item not found")
        plan = await db.get(Plan, plan_item.plan_id)
        if plan is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan not found")

        changes = request.field_changes
        for key in ("sets", "reps", "frequency_per_day"):
            if key in changes:
                setattr(plan_item, key, int(changes[key]))
        if "hold_seconds" in changes:
            plan_item.hold_seconds = float(changes["hold_seconds"])
        if "parameter_overrides" in changes:
            plan_item.parameter_overrides = {
                **plan_item.parameter_overrides,
                **changes["parameter_overrides"],
            }

        _record_plan_change(
            db,
            plan,
            user,
            "dosage_request_approve",
            {
                "request_id": str(request.id),
                "plan_item_id": str(request.plan_item_id),
                "requested_by": (str(request.requested_by) if request.requested_by else None),
                "field_changes": changes,
                "request_note": request.note,
                "resolution_note": body.note,
            },
        )
    else:
        request.status = DosageRequestStatus.REJECTED

    await db.commit()
    await db.refresh(request)
    return DosageRequestOut.model_validate(request)
