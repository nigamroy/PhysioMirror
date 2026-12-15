"""Server-side alert rules, evaluated on write (spec: alert rules).

Rules implemented:

1. ``pain_increase`` — for a session, ``pain_after - pain_before >= 3``
   (evaluated when an ``after`` pain entry is posted).
2. ``high_pain`` — any pain score >= 8 → severity ``critical``.
3. ``safety_violations`` — a session with >= ``SAFETY_VIOLATION_THRESHOLD``
   (default 3) rep-level violations.
4. ``inactivity`` — a patient with no completed session for
   ``INACTIVITY_ALERT_DAYS`` (default 2). Evaluated by
   :func:`run_inactivity_check`, callable from the nightly-able script
   ``scripts/check_inactivity.py`` and from
   ``POST /api/v1/admin/check-inactivity``. Deduplicated: skipped when an
   unacknowledged inactivity alert already exists for the patient.
"""

import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.models import (
    Alert,
    AlertSeverity,
    AlertType,
    PainEntry,
    PainTiming,
    RepResult,
    Role,
    Session,
    User,
    utcnow,
)
from app.security import as_utc

PAIN_INCREASE_DELTA = 3
HIGH_PAIN_SCORE = 8


async def _create_alert(
    db: AsyncSession,
    patient_id: uuid.UUID,
    alert_type: AlertType,
    severity: AlertSeverity,
    payload: dict[str, Any],
) -> Alert:
    alert = Alert(patient_id=patient_id, type=alert_type, severity=severity, payload=payload)
    db.add(alert)
    return alert


async def evaluate_session_alerts(db: AsyncSession, session: Session) -> list[Alert]:
    """Rule 3 — too many rep-level safety violations in one session."""
    settings = get_settings()
    result = await db.execute(
        select(RepResult.violations).where(RepResult.session_id == session.id)
    )
    violation_reps = sum(1 for v in result.scalars().all() if v)

    if violation_reps < settings.safety_violation_threshold:
        return []
    alert = await _create_alert(
        db,
        patient_id=session.patient_id,
        alert_type=AlertType.SAFETY_VIOLATIONS,
        severity=AlertSeverity.WARNING,
        payload={
            "session_id": str(session.id),
            "plan_item_id": str(session.plan_item_id) if session.plan_item_id else None,
            "reps_with_violations": violation_reps,
            "threshold": settings.safety_violation_threshold,
        },
    )
    return [alert]


async def evaluate_pain_entry_alerts(db: AsyncSession, entry: PainEntry) -> list[Alert]:
    """Rules 1 & 2 — high pain score; after-minus-before delta for a session."""
    alerts: list[Alert] = []

    if entry.score >= HIGH_PAIN_SCORE:
        alerts.append(
            await _create_alert(
                db,
                patient_id=entry.patient_id,
                alert_type=AlertType.HIGH_PAIN,
                severity=AlertSeverity.CRITICAL,
                payload={
                    "pain_entry_id": str(entry.id),
                    "session_id": str(entry.session_id) if entry.session_id else None,
                    "score": entry.score,
                },
            )
        )

    if entry.timing == PainTiming.AFTER and entry.session_id is not None:
        before = await db.execute(
            select(PainEntry)
            .where(
                PainEntry.session_id == entry.session_id,
                PainEntry.timing == PainTiming.BEFORE,
            )
            .order_by(PainEntry.created_at.desc())
            .limit(1)
        )
        before_entry = before.scalar_one_or_none()
        if before_entry is not None and entry.score - before_entry.score >= PAIN_INCREASE_DELTA:
            alerts.append(
                await _create_alert(
                    db,
                    patient_id=entry.patient_id,
                    alert_type=AlertType.PAIN_INCREASE,
                    severity=AlertSeverity.WARNING,
                    payload={
                        "session_id": str(entry.session_id),
                        "before_score": before_entry.score,
                        "after_score": entry.score,
                        "delta": entry.score - before_entry.score,
                    },
                )
            )

    return alerts


async def run_inactivity_check(db: AsyncSession, days: int | None = None) -> tuple[int, int]:
    """Rule 4 — no completed session for ``days`` days.

    Returns ``(patients_checked, alerts_created)``. Patients who never
    completed a session are measured against their account ``created_at``.
    Skips patients with an existing unacknowledged inactivity alert.
    """
    settings = get_settings()
    days = days if days is not None else settings.inactivity_alert_days
    cutoff = utcnow() - timedelta(days=days)

    patients = (await db.execute(select(User).where(User.role == Role.PATIENT))).scalars().all()
    alerts_created = 0

    for patient in patients:
        last = await db.execute(
            select(func.max(Session.started_at)).where(
                Session.patient_id == patient.id, Session.completed.is_(True)
            )
        )
        reference = last.scalar_one() or patient.created_at
        if as_utc(reference) >= cutoff:
            continue

        existing = await db.execute(
            select(Alert.id).where(
                Alert.patient_id == patient.id,
                Alert.type == AlertType.INACTIVITY,
                Alert.acknowledged_at.is_(None),
            )
        )
        if existing.scalar_one_or_none() is not None:
            continue

        await _create_alert(
            db,
            patient_id=patient.id,
            alert_type=AlertType.INACTIVITY,
            severity=AlertSeverity.INFO,
            payload={
                "days_inactive": days,
                "last_completed_session_at": (
                    as_utc(reference).isoformat() if reference is not None else None
                ),
            },
        )
        alerts_created += 1

    return len(patients), alerts_created
