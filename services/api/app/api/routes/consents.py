"""Consent records — users record and read their own consents."""

from fastapi import APIRouter, status
from sqlalchemy import select

from app.deps import CurrentUser, DbDep
from app.models import Consent
from app.schemas import ConsentCreate, ConsentOut

router = APIRouter(prefix="/consents", tags=["consents"])


@router.post("", response_model=ConsentOut, status_code=status.HTTP_201_CREATED)
async def create_consent(body: ConsentCreate, user: CurrentUser, db: DbDep) -> ConsentOut:
    """Record a consent decision (append-only history)."""
    consent = Consent(
        user_id=user.id,
        consent_type=body.consent_type,
        granted=body.granted,
        version=body.version,
    )
    db.add(consent)
    await db.commit()
    await db.refresh(consent)
    return ConsentOut.model_validate(consent)


@router.get("", response_model=list[ConsentOut])
async def list_consents(user: CurrentUser, db: DbDep) -> list[ConsentOut]:
    """The caller's own consent records."""
    result = await db.execute(
        select(Consent).where(Consent.user_id == user.id).order_by(Consent.timestamp)
    )
    return [ConsentOut.model_validate(c) for c in result.scalars().all()]
