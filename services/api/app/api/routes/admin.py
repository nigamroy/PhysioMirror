"""Admin operations — inactivity alert check and recording retention purge."""

from typing import Annotated

from fastapi import APIRouter, Depends

from app.deps import DbDep, require_role
from app.models import Role, User
from app.schemas import InactivityCheckResult, PurgeRecordingsResult
from app.services.alerts import run_inactivity_check
from app.services.recordings import purge_expired_recordings

router = APIRouter(prefix="/admin", tags=["admin"])

AdminUser = Annotated[User, Depends(require_role(Role.ADMIN))]


@router.post("/check-inactivity", response_model=InactivityCheckResult)
async def check_inactivity(
    db: DbDep,
    user: AdminUser,
) -> InactivityCheckResult:
    """Run the inactivity alert rule now (also runnable nightly via
    ``scripts/check_inactivity.py``)."""
    checked, created = await run_inactivity_check(db)
    await db.commit()
    return InactivityCheckResult(patients_checked=checked, alerts_created=created)


@router.post("/purge-recordings", response_model=PurgeRecordingsResult)
async def purge_recordings(
    db: DbDep,
    user: AdminUser,
) -> PurgeRecordingsResult:
    """Delete every ``session_recording`` row past its retention deadline
    (``expires_at`` — DPDP storage limitation). Expired rows already read as
    404; this sweep reclaims the storage."""
    purged = await purge_expired_recordings(db)
    await db.commit()
    return PurgeRecordingsResult(recordings_purged=purged)
