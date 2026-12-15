"""Seed the database with demo data — idempotent (upserts by email/key).

Usage (from ``services/api``):

    uv run python scripts/seed.py

Creates: 1 clinician, 2 patients, 1 caregiver, care links, the four exercise
templates from ``docs/EXERCISES.md``, an active plan with parameter overrides
for patient 1, plus a few sessions / rep_results / pain_entries.

All seeded users share the password ``Password123!`` (dev only).
"""

import asyncio
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession  # noqa: E402

from app.db import get_session_factory  # noqa: E402
from app.models import (  # noqa: E402
    CareLink,
    CareLinkRole,
    ClinicianProfile,
    ExerciseTemplate,
    PainEntry,
    PainTiming,
    PatientProfile,
    Plan,
    PlanItem,
    PlanStatus,
    RepResult,
    Role,
    Session,
    Side,
    User,
    utcnow,
)
from app.security import hash_password  # noqa: E402

PASSWORD = "Password123!"

# Exercise definitions shaped after docs/EXERCISES.md and the engine's
# ExerciseDefinition type. Landmark indices follow BlazePose numbering.
EXERCISE_DEFINITIONS: list[dict[str, Any]] = [
    {
        "id": "seated_knee_extension",
        "displayNameKey": "exercise.seatedKneeExtension",
        "side": "both",
        "cameraView": "side",
        "requiredLandmarks": [23, 24, 25, 26, 27, 28],
        "primaryAngle": {"a": 23, "vertex": 25, "b": 27},
        "rules": {
            "minAngleDeg": 90,
            "targetAngleDeg": 165,
            "toleranceDeg": 10,
            "holdMs": 3000,
            "maxSpeedDegPerSec": 120,
        },
        "parameters": {"startFlexionDeg": 90, "targetExtensionDeg": 165},
        "requiresClinicianReview": True,
    },
    {
        "id": "heel_slide",
        "displayNameKey": "exercise.heelSlide",
        "side": "both",
        "cameraView": "side",
        "requiredLandmarks": [23, 24, 25, 26, 27, 28],
        "primaryAngle": {"a": 23, "vertex": 25, "b": 27},
        "rules": {
            "minAngleDeg": 90,
            "targetAngleDeg": 110,
            "toleranceDeg": 10,
            "maxSpeedDegPerSec": 90,
        },
        "parameters": {"flexionTargetDeg": 110, "keepHipStable": True},
        "requiresClinicianReview": True,
    },
    {
        "id": "straight_leg_raise",
        "displayNameKey": "exercise.straightLegRaise",
        "side": "both",
        "cameraView": "side",
        "requiredLandmarks": [11, 12, 23, 24, 25, 26],
        "primaryAngle": {"a": 11, "vertex": 23, "b": 25},
        "rules": {
            "targetAngleDeg": 40,
            "toleranceDeg": 10,
            "keepStraightDeg": 10,
            "maxSpeedDegPerSec": 90,
        },
        "parameters": {"hipFlexionTargetDeg": 40, "kneeToleranceDeg": 10},
        "requiresClinicianReview": True,
    },
    {
        "id": "mini_squat",
        "displayNameKey": "exercise.miniSquat",
        "side": "both",
        "cameraView": "side",
        "requiredLandmarks": [23, 24, 25, 26, 27, 28],
        "primaryAngle": {"a": 23, "vertex": 25, "b": 27},
        "rules": {
            "minAngleDeg": 135,
            "toleranceDeg": 10,
            "maxSpeedDegPerSec": 90,
        },
        "parameters": {"maxKneeFlexionDeg": 45, "trunkLeanMaxDeg": 20},
        "requiresClinicianReview": True,
    },
]


async def get_or_create_user(
    db: AsyncSession,
    email: str,
    role: Role,
    phone: str | None = None,
) -> User:
    result = await db.execute(select(User).where(User.email == email))
    user = result.scalar_one_or_none()
    if user is None:
        user = User(
            email=email,
            phone=phone,
            password_hash=hash_password(PASSWORD),
            role=role,
        )
        db.add(user)
        await db.flush()
    return user


async def get_or_create_link(
    db: AsyncSession, patient: User, linked: User, relationship: str, role: CareLinkRole
) -> CareLink:
    result = await db.execute(
        select(CareLink).where(
            CareLink.patient_id == patient.id, CareLink.linked_user_id == linked.id
        )
    )
    link = result.scalar_one_or_none()
    if link is None:
        link = CareLink(
            patient_id=patient.id,
            linked_user_id=linked.id,
            relationship=relationship,
            role=role,
        )
        db.add(link)
        await db.flush()
    return link


async def upsert_template(db: AsyncSession, definition: dict[str, Any]) -> ExerciseTemplate:
    key = str(definition["id"])
    result = await db.execute(select(ExerciseTemplate).where(ExerciseTemplate.key == key))
    template = result.scalar_one_or_none()
    if template is None:
        template = ExerciseTemplate(key=key, version=1, definition=definition)
        db.add(template)
    else:
        template.definition = definition
    await db.flush()
    return template


async def seed() -> None:
    factory = get_session_factory()
    async with factory() as db:
        # --- users ------------------------------------------------------
        await get_or_create_user(db, "admin@rehabcoach.dev", Role.ADMIN)
        clinician = await get_or_create_user(db, "clinician@rehabcoach.dev", Role.CLINICIAN)
        if (
            await db.execute(
                select(ClinicianProfile).where(ClinicianProfile.user_id == clinician.id)
            )
        ).scalar_one_or_none() is None:
            db.add(
                ClinicianProfile(
                    user_id=clinician.id,
                    registration_number="PT-2024-0042",
                    specialty="Orthopedic rehabilitation",
                    organization="PhysioMirror Clinic",
                )
            )

        patient1 = await get_or_create_user(db, "patient1@rehabcoach.dev", Role.PATIENT)
        patient2 = await get_or_create_user(db, "patient2@rehabcoach.dev", Role.PATIENT)
        caregiver = await get_or_create_user(db, "caregiver@rehabcoach.dev", Role.CAREGIVER)

        for patient, surgery, days_ago in (
            (patient1, "Total knee arthroplasty", 21),
            (patient2, "ACL reconstruction", 10),
        ):
            if (
                await db.execute(select(PatientProfile).where(PatientProfile.user_id == patient.id))
            ).scalar_one_or_none() is None:
                db.add(
                    PatientProfile(
                        user_id=patient.id,
                        surgery_type=surgery,
                        surgery_date=date.today() - timedelta(days=days_ago),
                        notes="Seeded demo patient.",
                    )
                )

        # --- care links ---------------------------------------------------
        await get_or_create_link(
            db, patient1, clinician, "treating physiotherapist", CareLinkRole.CLINICIAN
        )
        await get_or_create_link(
            db, patient2, clinician, "treating physiotherapist", CareLinkRole.CLINICIAN
        )
        await get_or_create_link(db, patient1, caregiver, "spouse", CareLinkRole.CAREGIVER)

        # --- exercise templates -------------------------------------------
        templates = {d["id"]: await upsert_template(db, d) for d in EXERCISE_DEFINITIONS}

        # --- plans ----------------------------------------------------------
        existing_plan = (
            (await db.execute(select(Plan).where(Plan.patient_id == patient1.id))).scalars().first()
        )
        if existing_plan is None:
            plan1 = Plan(
                patient_id=patient1.id,
                clinician_id=clinician.id,
                start_date=date.today() - timedelta(days=7),
                end_date=date.today() + timedelta(days=21),
                status=PlanStatus.ACTIVE,
            )
            db.add(plan1)
            await db.flush()
            db.add_all(
                [
                    PlanItem(
                        plan_id=plan1.id,
                        exercise_template_id=templates["seated_knee_extension"].id,
                        side=Side.RIGHT,
                        sets=3,
                        reps=10,
                        hold_seconds=3,
                        frequency_per_day=2,
                        parameter_overrides={"targetAngleDeg": 160, "holdMs": 3000},
                    ),
                    PlanItem(
                        plan_id=plan1.id,
                        exercise_template_id=templates["heel_slide"].id,
                        side=Side.RIGHT,
                        sets=2,
                        reps=12,
                        hold_seconds=0,
                        frequency_per_day=2,
                        parameter_overrides={"minAngleDeg": 100},
                    ),
                    PlanItem(
                        plan_id=plan1.id,
                        exercise_template_id=templates["mini_squat"].id,
                        side=Side.BOTH,
                        sets=2,
                        reps=8,
                        hold_seconds=0,
                        frequency_per_day=1,
                        parameter_overrides={"minAngleDeg": 140},
                    ),
                ]
            )
            await db.flush()

            plan2 = Plan(
                patient_id=patient2.id,
                clinician_id=clinician.id,
                start_date=date.today(),
                status=PlanStatus.DRAFT,
            )
            db.add(plan2)
            await db.flush()
            db.add(
                PlanItem(
                    plan_id=plan2.id,
                    exercise_template_id=templates["straight_leg_raise"].id,
                    side=Side.LEFT,
                    sets=3,
                    reps=10,
                    hold_seconds=2,
                    frequency_per_day=1,
                    parameter_overrides={"targetAngleDeg": 35},
                )
            )
            await db.flush()
        else:
            plan1 = existing_plan

        # --- sessions / rep_results / pain ---------------------------------
        if (
            await db.execute(select(Session.id).where(Session.patient_id == patient1.id).limit(1))
        ).scalar_one_or_none() is None:
            items = (
                (await db.execute(select(PlanItem).where(PlanItem.plan_id == plan1.id)))
                .scalars()
                .all()
            )
            item = items[0]
            for idx, hours_ago in enumerate((26, 3)):
                session = Session(
                    patient_id=patient1.id,
                    plan_item_id=item.id,
                    started_at=utcnow() - timedelta(hours=hours_ago),
                    ended_at=utcnow() - timedelta(hours=hours_ago) + timedelta(minutes=12),
                    completed=True,
                    summary={"completedReps": 8, "targetReps": 10, "peakAngleDeg": 158.4},
                    app_version="0.1.0",
                    model_variant="blazepose_lite",
                )
                db.add(session)
                await db.flush()
                for rep_idx in range(3):
                    db.add(
                        RepResult(
                            session_id=session.id,
                            rep_index=rep_idx,
                            peak_angle=150.0 + rep_idx * 3 + idx,
                            valid=True,
                            violations=[],
                        )
                    )
                db.add(
                    PainEntry(
                        patient_id=patient1.id,
                        session_id=session.id,
                        timing=PainTiming.BEFORE,
                        score=3,
                    )
                )
                db.add(
                    PainEntry(
                        patient_id=patient1.id,
                        session_id=session.id,
                        timing=PainTiming.AFTER,
                        score=4,
                    )
                )

        await db.commit()

    print("Seed complete. Users (password 'Password123!'):")
    for email in (
        "admin@rehabcoach.dev",
        "clinician@rehabcoach.dev",
        "patient1@rehabcoach.dev",
        "patient2@rehabcoach.dev",
        "caregiver@rehabcoach.dev",
    ):
        print(f"  - {email}")


if __name__ == "__main__":
    asyncio.run(seed())
