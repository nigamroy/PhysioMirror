"""Test fixtures — the suite runs entirely on SQLite via aiosqlite, so no
Postgres is required. Each test gets a fresh in-memory database (StaticPool
keeps the single shared connection alive for the test's duration).
"""

import uuid
from collections.abc import AsyncGenerator
from dataclasses import dataclass, field
from datetime import date

import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

from app.db import Base, get_db
from app.main import create_app
from app.models import (
    CareLink,
    CareLinkRole,
    ExerciseTemplate,
    Plan,
    PlanItem,
    PlanStatus,
    Role,
    Side,
    User,
)
from app.security import hash_password

PASSWORD = "Password123!"

TEMPLATE_DEFINITION = {
    "id": "seated_knee_extension",
    "displayNameKey": "exercise.seatedKneeExtension",
    "side": "both",
    "cameraView": "side",
    "requiredLandmarks": [23, 25, 27],
    "primaryAngle": {"a": 23, "vertex": 25, "b": 27},
    "rules": {"targetAngleDeg": 165, "holdMs": 3000},
    "parameters": {},
    "requiresClinicianReview": True,
}


@pytest_asyncio.fixture
async def session_factory() -> AsyncGenerator[async_sessionmaker[AsyncSession], None]:
    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    # SQLite does not enforce FKs by default; the models rely on DB-level
    # ON DELETE CASCADE/SET NULL, so turn enforcement on.
    from sqlalchemy import event

    @event.listens_for(engine.sync_engine, "connect")
    def _fk_on(dbapi_conn: object, _: object) -> None:
        cursor = dbapi_conn.cursor()  # type: ignore[attr-defined]
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield async_sessionmaker(engine, expire_on_commit=False)
    await engine.dispose()


@pytest_asyncio.fixture
async def db(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncGenerator[AsyncSession, None]:
    async with session_factory() as session:
        yield session


@pytest_asyncio.fixture
async def client(
    session_factory: async_sessionmaker[AsyncSession],
) -> AsyncGenerator[AsyncClient, None]:
    app = create_app()

    async def _override_get_db() -> AsyncGenerator[AsyncSession, None]:
        async with session_factory() as session:
            yield session

    app.dependency_overrides[get_db] = _override_get_db
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as test_client:
        yield test_client


async def create_user(
    db: AsyncSession,
    email: str,
    role: Role,
    password: str = PASSWORD,
) -> User:
    user = User(email=email, password_hash=hash_password(password), role=role)
    db.add(user)
    await db.commit()
    return user


async def auth_headers(client: AsyncClient, email: str, password: str = PASSWORD) -> dict[str, str]:
    resp = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@dataclass
class World:
    """Standard dataset: clinician+clinician2, caregiver, patient1+patient2,
    care links, exercise templates, an active plan with two items."""

    admin: User
    clinician: User
    clinician2: User  # not linked to anyone
    caregiver: User
    patient1: User
    patient2: User
    patient3: User  # not linked to anyone
    templates: dict[str, ExerciseTemplate] = field(default_factory=dict)
    plan: Plan | None = None
    plan_items: list[PlanItem] = field(default_factory=list)


@pytest_asyncio.fixture
async def world(db: AsyncSession) -> World:
    admin = await create_user(db, "admin@test.dev", Role.ADMIN)
    clinician = await create_user(db, "clinician@test.dev", Role.CLINICIAN)
    clinician2 = await create_user(db, "clinician2@test.dev", Role.CLINICIAN)
    caregiver = await create_user(db, "caregiver@test.dev", Role.CAREGIVER)
    patient1 = await create_user(db, "patient1@test.dev", Role.PATIENT)
    patient2 = await create_user(db, "patient2@test.dev", Role.PATIENT)
    patient3 = await create_user(db, "patient3@test.dev", Role.PATIENT)

    db.add_all(
        [
            CareLink(
                patient_id=patient1.id,
                linked_user_id=clinician.id,
                relationship="physio",
                role=CareLinkRole.CLINICIAN,
            ),
            CareLink(
                patient_id=patient2.id,
                linked_user_id=clinician.id,
                relationship="physio",
                role=CareLinkRole.CLINICIAN,
            ),
            CareLink(
                patient_id=patient1.id,
                linked_user_id=caregiver.id,
                relationship="spouse",
                role=CareLinkRole.CAREGIVER,
            ),
        ]
    )

    templates: dict[str, ExerciseTemplate] = {}
    for key in ("seated_knee_extension", "heel_slide"):
        template = ExerciseTemplate(
            key=key,
            version=1,
            definition={**TEMPLATE_DEFINITION, "id": key},
            # Wellness-safe so self_user catalog/plan tests can use them;
            # clinical templates are created per-test as needed.
            clinical_only=False,
        )
        db.add(template)
        templates[key] = template
    await db.flush()

    plan = Plan(
        patient_id=patient1.id,
        clinician_id=clinician.id,
        start_date=date.today(),
        status=PlanStatus.ACTIVE,
    )
    db.add(plan)
    await db.flush()
    items = [
        PlanItem(
            plan_id=plan.id,
            exercise_template_id=t.id,
            side=Side.RIGHT,
            sets=3,
            reps=10,
            hold_seconds=3,
            frequency_per_day=2,
            parameter_overrides={"targetAngleDeg": 160},
        )
        for t in templates.values()
    ]
    db.add_all(items)
    await db.commit()
    for item in items:
        await db.refresh(item)
    await db.refresh(plan)

    return World(
        admin=admin,
        clinician=clinician,
        clinician2=clinician2,
        caregiver=caregiver,
        patient1=patient1,
        patient2=patient2,
        patient3=patient3,
        templates=templates,
        plan=plan,
        plan_items=items,
    )


async def get_user_id(client: AsyncClient, headers: dict[str, str]) -> uuid.UUID:
    resp = await client.get("/api/v1/auth/me", headers=headers)
    assert resp.status_code == 200, resp.text
    return uuid.UUID(resp.json()["user"]["id"])


async def patient_ids(db: AsyncSession) -> list[uuid.UUID]:
    result = await db.execute(select(User.id).where(User.role == Role.PATIENT))
    return list(result.scalars().all())
