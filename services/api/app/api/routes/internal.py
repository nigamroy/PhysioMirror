"""Internal maintenance endpoint — called by the routing Worker's cron trigger.

Not a user-facing surface: guarded by the ``CF_AI_API_TOKEN`` shared secret
(the same bearer the container already uses to call the Worker's internal AI
proxy) instead of a JWT. The Worker's ``scheduled`` handler invokes this once
a day (``triggers.crons`` in wrangler.jsonc) so the inactivity alert rule and
the recording-retention purge actually run in production — the admin router
exposes the same operations for manual runs.
"""

from typing import Annotated

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel

from app.config import get_settings
from app.deps import DbDep
from app.services.alerts import run_inactivity_check
from app.services.recordings import purge_expired_recordings

router = APIRouter(prefix="/internal", tags=["internal"])


class MaintenanceResult(BaseModel):
    patients_checked: int
    inactivity_alerts_created: int
    recordings_purged: int


async def _require_internal_token(
    authorization: Annotated[str | None, Header()] = None,
) -> None:
    token = get_settings().cf_ai_api_token
    if not token or authorization != f"Bearer {token}":
        raise HTTPException(status_code=401, detail="Unauthorized")


@router.post(
    "/maintenance",
    response_model=MaintenanceResult,
    dependencies=[Depends(_require_internal_token)],
)
async def run_maintenance(db: DbDep) -> MaintenanceResult:
    """Nightly sweep: inactivity alerts + expired-recording purge."""
    checked, created = await run_inactivity_check(db)
    purged = await purge_expired_recordings(db)
    await db.commit()
    return MaintenanceResult(
        patients_checked=checked,
        inactivity_alerts_created=created,
        recordings_purged=purged,
    )
