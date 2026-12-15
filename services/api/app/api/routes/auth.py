"""Auth endpoints: register, login, refresh (rotating), logout, /me.

Refresh tokens are persisted in ``refresh_tokens`` and rotated on every use:
the presented token's row is revoked and a fresh row is issued, so a reused
refresh token fails. ``logout`` revokes the presented refresh token.
"""

import uuid
from datetime import timedelta

import jwt as pyjwt
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.deps import CurrentUser, DbDep
from app.models import (
    ClinicianProfile,
    PatientProfile,
    RefreshToken,
    Role,
    User,
    utcnow,
)
from app.schemas import (
    ClinicianProfileOut,
    LoginRequest,
    LogoutRequest,
    MeOut,
    PatientProfileOut,
    RefreshRequest,
    RegisterRequest,
    TokenPair,
    UserOut,
)
from app.security import (
    as_utc,
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_password,
    verify_password,
)
from app.services.rate_limit import auth_rate_limit

router = APIRouter(prefix="/auth", tags=["auth"])


async def _issue_token_pair(db: AsyncSession, user: User) -> TokenPair:
    """Create a refresh-token row + signed access/refresh JWT pair."""
    settings = get_settings()
    token_row = RefreshToken(
        user_id=user.id,
        expires_at=utcnow() + timedelta(days=settings.refresh_token_expire_days),
    )
    db.add(token_row)
    await db.flush()
    return TokenPair(
        access_token=create_access_token(user.id, user.role.value),
        refresh_token=create_refresh_token(user.id, token_row.id),
    )


@router.post(
    "/register",
    response_model=TokenPair,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(auth_rate_limit)],
)
async def register(body: RegisterRequest, db: DbDep) -> TokenPair:
    """Self-register as ``patient``, ``caregiver`` or ``self_user`` (Phase 7,
    D6 self-serve wellness).

    Clinician/admin accounts are not self-serve — the schema restricts
    ``role`` to ``patient``/``caregiver``/``self_user`` (422 otherwise).
    Clinician and admin accounts are provisioned via ``scripts/seed.py`` or
    admin tooling.
    """
    existing = await db.execute(select(User.id).where(User.email == body.email))
    if existing.scalar_one_or_none() is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, detail="Email already registered")

    user = User(
        email=body.email,
        phone=body.phone,
        password_hash=hash_password(body.password),
        role=Role(body.role),
        preferred_language=body.preferred_language,
    )
    db.add(user)
    await db.flush()
    if user.role in (Role.PATIENT, Role.SELF_USER):
        db.add(PatientProfile(user_id=user.id))
        await db.flush()
    tokens = await _issue_token_pair(db, user)
    await db.commit()
    return tokens


@router.post("/login", response_model=TokenPair, dependencies=[Depends(auth_rate_limit)])
async def login(body: LoginRequest, db: DbDep) -> TokenPair:
    result = await db.execute(select(User).where(User.email == body.email.lower()))
    user = result.scalar_one_or_none()
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    tokens = await _issue_token_pair(db, user)
    await db.commit()
    return tokens


@router.post("/refresh", response_model=TokenPair)
async def refresh(body: RefreshRequest, db: DbDep) -> TokenPair:
    """Rotate a refresh token: revoke the presented one, issue a new pair."""
    try:
        payload = decode_token(body.refresh_token)
        if payload.get("type") != "refresh":
            raise ValueError("wrong token type")
        token_id = uuid.UUID(str(payload["jti"]))
        user_id = uuid.UUID(str(payload["sub"]))
    except (pyjwt.PyJWTError, KeyError, ValueError):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token") from None

    row = await db.get(RefreshToken, token_id)
    if row is None or row.user_id != user_id:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Invalid refresh token")
    if row.revoked_at is not None or as_utc(row.expires_at) <= utcnow():
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="Refresh token revoked or expired")

    user = await db.get(User, user_id)
    if user is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, detail="User no longer exists")

    row.revoked_at = utcnow()  # rotate: old token is dead from here on
    tokens = await _issue_token_pair(db, user)
    await db.commit()
    return tokens


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(body: LogoutRequest, db: DbDep) -> None:
    """Revoke the presented refresh token (idempotent — never fails)."""
    try:
        payload = decode_token(body.refresh_token)
        if payload.get("type") != "refresh":
            return
        token_id = uuid.UUID(str(payload["jti"]))
    except (pyjwt.PyJWTError, KeyError, ValueError):
        return
    row = await db.get(RefreshToken, token_id)
    if row is not None and row.revoked_at is None:
        row.revoked_at = utcnow()
        await db.commit()


@router.get("/me", response_model=MeOut)
async def me(user: CurrentUser, db: DbDep) -> MeOut:
    """Current user + role-specific profile."""
    patient_profile = None
    clinician_profile = None
    if user.role in (Role.PATIENT, Role.SELF_USER):
        result = await db.execute(select(PatientProfile).where(PatientProfile.user_id == user.id))
        row = result.scalar_one_or_none()
        patient_profile = PatientProfileOut.model_validate(row) if row else None
    elif user.role == Role.CLINICIAN:
        result = await db.execute(
            select(ClinicianProfile).where(ClinicianProfile.user_id == user.id)
        )
        row = result.scalar_one_or_none()
        clinician_profile = ClinicianProfileOut.model_validate(row) if row else None
    return MeOut(
        user=UserOut.model_validate(user),
        patient_profile=patient_profile,
        clinician_profile=clinician_profile,
    )
