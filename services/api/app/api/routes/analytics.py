"""Analytics — adherence, ROM trend, pain trend. All link-scoped."""

import uuid
from datetime import date, datetime, timedelta

from fastapi import APIRouter, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.orm import selectinload

from app.deps import CurrentUser, DbDep, assert_patient_access
from app.models import PainEntry, Plan, PlanItem, RepResult, Role, Session
from app.schemas import AdherenceOut, PainPoint, RomPoint

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _resolve_patient_id(user_id: uuid.UUID, role: Role, patient_id: uuid.UUID | None) -> uuid.UUID:
    if patient_id is not None:
        return patient_id
    if role in (Role.PATIENT, Role.SELF_USER):
        return user_id
    raise HTTPException(
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        detail="patient_id query parameter is required for this role",
    )


@router.get("/adherence", response_model=AdherenceOut)
async def adherence(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
    from_date: date = Query(alias="from"),
    to_date: date = Query(alias="to"),
) -> AdherenceOut:
    """% of planned sessions completed in [from, to].

    Planned sessions = for each plan overlapping the range, for each plan
    item, ``frequency_per_day * overlap_days``. Completed sessions = rows in
    ``sessions`` with ``completed = true`` started within the range for those
    plan items. Sessions above plan are still counted toward completion.
    """
    target = _resolve_patient_id(user.id, user.role, patient_id)
    await assert_patient_access(db, user, target)
    if to_date < from_date:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail="to < from")

    plans = (
        (
            await db.execute(
                select(Plan)
                .options(selectinload(Plan.items))
                .where(
                    Plan.patient_id == target,
                    Plan.start_date <= to_date,
                    (Plan.end_date.is_(None)) | (Plan.end_date >= from_date),
                )
            )
        )
        .scalars()
        .all()
    )

    planned = 0
    item_ids: list[uuid.UUID] = []
    for plan in plans:
        plan_end = plan.end_date if plan.end_date is not None else to_date
        overlap_start = max(plan.start_date, from_date)
        overlap_end = min(plan_end, to_date)
        days = max((overlap_end - overlap_start).days + 1, 0)
        for item in plan.items:
            item_ids.append(item.id)
            planned += item.frequency_per_day * days

    completed = 0
    if item_ids:
        result = await db.execute(
            select(func.count())
            .select_from(Session)
            .where(
                Session.plan_item_id.in_(item_ids),
                Session.completed.is_(True),
                Session.started_at >= datetime.combine(from_date, datetime.min.time()),
                Session.started_at
                < datetime.combine(to_date, datetime.min.time()) + timedelta(days=1),
            )
        )
        completed = result.scalar_one()

    pct = round(100.0 * completed / planned, 2) if planned > 0 else 0.0
    return AdherenceOut(
        patient_id=target,
        from_date=from_date,
        to_date=to_date,
        planned_sessions=planned,
        completed_sessions=completed,
        adherence_pct=pct,
    )


@router.get("/rom-trend", response_model=list[RomPoint])
async def rom_trend(
    user: CurrentUser,
    db: DbDep,
    plan_item_id: uuid.UUID = Query(),
) -> list[RomPoint]:
    """Per-session max ``peak_angle`` series for one plan item."""
    plan_item = await db.get(PlanItem, plan_item_id)
    if plan_item is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan item not found")
    plan = await db.get(Plan, plan_item.plan_id)
    if plan is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, detail="Plan not found")
    await assert_patient_access(db, user, plan.patient_id)

    result = await db.execute(
        select(
            Session.id,
            Session.started_at,
            func.max(RepResult.peak_angle),
        )
        .join(RepResult, RepResult.session_id == Session.id)
        .where(Session.plan_item_id == plan_item_id)
        .group_by(Session.id, Session.started_at)
        .order_by(Session.started_at.asc())
    )
    return [
        RomPoint(session_id=row[0], recorded_at=row[1], max_peak_angle=row[2])
        for row in result.all()
    ]


@router.get("/pain-trend", response_model=list[PainPoint])
async def pain_trend(
    user: CurrentUser,
    db: DbDep,
    patient_id: uuid.UUID | None = Query(default=None),
) -> list[PainPoint]:
    """Chronological pain-score series for a patient."""
    target = _resolve_patient_id(user.id, user.role, patient_id)
    await assert_patient_access(db, user, target)

    result = await db.execute(
        select(PainEntry).where(PainEntry.patient_id == target).order_by(PainEntry.created_at.asc())
    )
    return [
        PainPoint(
            recorded_at=e.created_at,
            session_id=e.session_id,
            timing=e.timing,
            score=e.score,
            location=e.location,
        )
        for e in result.scalars().all()
    ]
