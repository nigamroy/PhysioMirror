"""Rehab plans — clinician-authored, items carry parameter overrides."""

import uuid
from typing import Any

from fastapi import APIRouter, HTTPException, Path, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbDep, assert_patient_access, is_linked
from app.models import (
    ExerciseTemplate,
    Plan,
    PlanChange,
    PlanItem,
    PlanStatus,
    ProtocolTemplate,
    Role,
    Side,
    User,
)
from app.schemas import (
    ApplyProtocolIn,
    PlanChangeOut,
    PlanCreate,
    PlanItemIn,
    PlanItemOut,
    PlanOut,
    PlanUpdate,
    ProtocolWeekItem,
)

router = APIRouter(prefix="/plans", tags=["plans"])


def _record_plan_change(
    db: AsyncSession, plan: Plan, user: User, change_type: str, payload: dict[str, Any]
) -> None:
    """Append one audit row to ``plan_change`` for a plan mutation (Phase 5)."""
    db.add(
        PlanChange(
            plan_id=plan.id,
            patient_id=plan.patient_id,
            actor_id=user.id,
            actor_role=user.role.value,
            change_type=change_type,
            payload=payload,
        )
    )


def _plan_out(plan: Plan) -> PlanOut:
    out = PlanOut.model_validate(plan)
    out.items = [PlanItemOut.model_validate(i) for i in plan.items]
    return out


async def _get_plan_or_404(db: DbDep, plan_id: uuid.UUID) -> Plan:
    result = await db.execute(
        select(Plan).options(selectinload(Plan.items)).where(Plan.id == plan_id)
    )
    plan = result.scalar_one_or_none()
    if plan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan not found")
    return plan


async def _require_plan_write_access(db: DbDep, user: User, patient_id: uuid.UUID) -> None:
    """Plan writes: a linked clinician, an admin, or a ``self_user`` for
    their own plans only (Phase 7, D6 self-serve wellness)."""
    if user.role == Role.ADMIN:
        return
    if user.role == Role.SELF_USER:
        if user.id == patient_id:
            return
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Self-serve users may only write their own plans",
        )
    if user.role != Role.CLINICIAN:
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Only clinicians may write plans")
    if not await is_linked(db, patient_id, user.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, detail="Not linked to this patient")


async def _validate_items(db: DbDep, items: list[PlanItemIn], patient: User) -> None:
    """Every referenced exercise template must exist — and, when the patient
    is a ``self_user``, must be wellness-safe (``clinical_only=false``).
    Clinical templates are prescriber-only (Phase 8, fail closed)."""
    for item in items:
        template = await db.get(ExerciseTemplate, item.exercise_template_id)
        if template is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown exercise_template_id: {item.exercise_template_id}",
            )
        if patient.role == Role.SELF_USER and template.clinical_only:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Exercise template '{template.key}' requires clinician "
                "supervision and cannot be used in a self-serve plan",
            )


def _new_items(plan_id: uuid.UUID, items: list[PlanItemIn]) -> list[PlanItem]:
    return [
        PlanItem(
            plan_id=plan_id,
            exercise_template_id=i.exercise_template_id,
            side=i.side,
            sets=i.sets,
            reps=i.reps,
            hold_seconds=i.hold_seconds,
            frequency_per_day=i.frequency_per_day,
            parameter_overrides=i.parameter_overrides,
        )
        for i in items
    ]


@router.post("", response_model=PlanOut, status_code=status.HTTP_201_CREATED)
async def create_plan(body: PlanCreate, user: CurrentUser, db: DbDep) -> PlanOut:
    """Create a plan — linked clinician/admin for a patient, or a
    ``self_user`` for themself (Phase 7 self-serve)."""
    await _require_plan_write_access(db, user, body.patient_id)
    patient = await db.get(User, body.patient_id)
    if patient is None or patient.role not in (Role.PATIENT, Role.SELF_USER):
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Patient not found")
    await _validate_items(db, body.items, patient)

    plan = Plan(
        patient_id=body.patient_id,
        clinician_id=user.id if user.role == Role.CLINICIAN else None,
        start_date=body.start_date,
        end_date=body.end_date,
        status=body.status,
    )
    db.add(plan)
    await db.flush()
    for item in _new_items(plan.id, body.items):
        db.add(item)
    _record_plan_change(db, plan, user, "create", body.model_dump(mode="json"))
    await db.commit()
    return _plan_out(await _get_plan_or_404(db, plan.id))


@router.put("/{plan_id}", response_model=PlanOut)
async def update_plan(
    body: PlanUpdate,
    user: CurrentUser,
    db: DbDep,
    plan_id: uuid.UUID = Path(),
) -> PlanOut:
    """Update plan fields and/or replace its items (clinician on linked
    patient, or admin)."""
    plan = await _get_plan_or_404(db, plan_id)
    await _require_plan_write_access(db, user, plan.patient_id)

    if body.start_date is not None:
        plan.start_date = body.start_date
    if body.end_date is not None:
        plan.end_date = body.end_date
    if body.status is not None:
        plan.status = body.status
    if body.items is not None:
        patient = await db.get(User, plan.patient_id)
        if patient is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Patient not found")
        await _validate_items(db, body.items, patient)
        # Collection assignment: delete-orphan drops the old rows and the
        # new items enter via save-update cascade, keeping the loaded
        # ``plan.items`` collection in sync for the response below.
        plan.items = _new_items(plan.id, body.items)
    _record_plan_change(db, plan, user, "update", body.model_dump(mode="json", exclude_unset=True))
    await db.commit()
    return _plan_out(await _get_plan_or_404(db, plan.id))


def _resolve_patient_id(user: User, patient_id: uuid.UUID | None) -> uuid.UUID:
    """Patients/self-serve users default to themselves; staff must pass
    ``patient_id``."""
    if patient_id is not None:
        return patient_id
    if user.role in (Role.PATIENT, Role.SELF_USER):
        return user.id
    raise HTTPException(
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail="patient_id query parameter is required for this role",
    )


@router.get("", response_model=list[PlanOut])
async def list_plans(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
) -> list[PlanOut]:
    """List plans for a patient (defaults to the caller when patient)."""
    target = _resolve_patient_id(user, patient_id)
    await assert_patient_access(db, user, target)
    result = await db.execute(
        select(Plan)
        .options(selectinload(Plan.items))
        .where(Plan.patient_id == target)
        .order_by(Plan.start_date.desc())
    )
    return [_plan_out(p) for p in result.scalars().all()]


@router.get("/active", response_model=PlanOut)
async def get_active_plan(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
) -> PlanOut:
    """The patient's currently active plan (self / linked caregiver /
    linked clinician / admin)."""
    target = _resolve_patient_id(user, patient_id)
    await assert_patient_access(db, user, target)
    result = await db.execute(
        select(Plan)
        .options(selectinload(Plan.items))
        .where(Plan.patient_id == target, Plan.status == PlanStatus.ACTIVE)
        .order_by(Plan.start_date.desc())
        .limit(1)
    )
    plan = result.scalar_one_or_none()
    if plan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="No active plan")
    return _plan_out(plan)


@router.get("/{plan_id}/changes", response_model=list[PlanChangeOut])
async def list_plan_changes(
    user: CurrentUser,
    db: DbDep,
    plan_id: uuid.UUID = Path(),
) -> list[PlanChangeOut]:
    """Audit trail for one plan, newest first.

    Readable by the plan's patient, a linked clinician/caregiver, or admin —
    it's audit metadata (who changed what, when), not clinical data, so
    caregivers are included (unlike raw session recordings)."""
    plan = await _get_plan_or_404(db, plan_id)
    await assert_patient_access(db, user, plan.patient_id)
    result = await db.execute(
        select(PlanChange)
        .where(PlanChange.plan_id == plan_id)
        .order_by(PlanChange.created_at.desc())
    )
    return [PlanChangeOut.model_validate(c) for c in result.scalars().all()]


# --- Protocol application (Phase 8) -------------------------------------------


async def _get_protocol_or_404(db: DbDep, ident: str) -> ProtocolTemplate:
    """Resolve a protocol template by UUID or stable ``key``."""
    try:
        parsed: uuid.UUID | str = uuid.UUID(ident)
    except ValueError:
        parsed = ident
    stmt = select(ProtocolTemplate)
    stmt = (
        stmt.where(ProtocolTemplate.id == parsed)
        if isinstance(parsed, uuid.UUID)
        else stmt.where(ProtocolTemplate.key == parsed)
    )
    protocol = (await db.execute(stmt)).scalar_one_or_none()
    if protocol is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Protocol template not found")
    return protocol


@router.post("/{plan_id}/apply-protocol", response_model=PlanOut)
async def apply_protocol(
    body: ApplyProtocolIn,
    user: CurrentUser,
    db: DbDep,
    response: Response,
    plan_id: uuid.UUID = Path(),
) -> PlanOut:
    """Replace the plan's items with a protocol template's week-1 items.

    Clinician (linked to the plan's patient) or admin only — protocols are
    prescriber content, so patients/caregivers/self-serve users get 403.

    The mutation is recorded as a ``plan_change`` row
    (``change_type='apply_protocol'``). ``client_request_id`` dedupes
    retries: a repeat with the same key returns the already-applied plan.
    """
    plan = await _get_plan_or_404(db, plan_id)

    allowed = user.role == Role.ADMIN or (
        user.role == Role.CLINICIAN and await is_linked(db, plan.patient_id, user.id)
    )
    if not allowed:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            detail="Only a linked clinician or admin may apply a protocol",
        )

    # Idempotency: the apply is recorded as a plan_change carrying the
    # client_request_id, so a retry finds its original write.
    if body.client_request_id is not None:
        existing = (
            (
                await db.execute(
                    select(PlanChange.id).where(
                        PlanChange.plan_id == plan.id,
                        PlanChange.change_type == "apply_protocol",
                        PlanChange.payload["client_request_id"].as_string()
                        == body.client_request_id,
                    )
                )
            )
            .scalars()
            .first()
        )
        if existing is not None:
            return _plan_out(plan)

    protocol = await _get_protocol_or_404(db, body.protocol_template_id)
    if not protocol.weeks:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Protocol template has no weeks",
        )
    try:
        week_items = [
            ProtocolWeekItem.model_validate(i) for i in protocol.weeks[0]["items"]
        ]
    except (KeyError, TypeError, ValueError):
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Protocol template week 1 items are malformed",
        ) from None

    resolved: list[tuple[ProtocolWeekItem, uuid.UUID]] = []
    for item in week_items:
        template = (
            await db.execute(
                select(ExerciseTemplate).where(
                    ExerciseTemplate.key == item.exercise_template_key
                )
            )
        ).scalar_one_or_none()
        if template is None:
            raise HTTPException(
                status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Protocol references unknown exercise_template_key: "
                f"{item.exercise_template_key}",
            )
        resolved.append((item, template.id))

    if body.start_date is not None:
        plan.start_date = body.start_date

    # Replace items via the relationship collection (delete-orphan cascade)
    # so the loaded ``plan.items`` stays consistent for the response.
    plan.items = [
        PlanItem(
            plan_id=plan.id,
            exercise_template_id=template_id,
            side=Side.BOTH,
            sets=item.sets,
            reps=item.reps,
            hold_seconds=item.hold_seconds,
            frequency_per_day=item.frequency_per_day,
        )
        for item, template_id in resolved
    ]

    _record_plan_change(
        db,
        plan,
        user,
        "apply_protocol",
        {
            "protocol_template_id": str(protocol.id),
            "protocol_key": protocol.key,
            "week": 1,
            "start_date": body.start_date.isoformat() if body.start_date else None,
            "client_request_id": body.client_request_id,
            "items": [i.model_dump(mode="json") for i in week_items],
        },
    )
    await db.commit()
    return _plan_out(await _get_plan_or_404(db, plan.id))
