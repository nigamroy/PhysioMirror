"""Nightly-able inactivity alert check.

Usage (from ``services/api``)::

    uv run python scripts/check_inactivity.py [days]

Evaluates alert rule 4 (no completed session for N days) for every patient
and writes ``inactivity`` alerts. The same check is exposed to admins as
``POST /api/v1/admin/check-inactivity``.
"""

import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.db import get_session_factory  # noqa: E402
from app.services.alerts import run_inactivity_check  # noqa: E402


async def main() -> None:
    days = int(sys.argv[1]) if len(sys.argv) > 1 else None
    factory = get_session_factory()
    async with factory() as db:
        checked, created = await run_inactivity_check(db, days=days)
        await db.commit()
    print(f"inactivity check: {checked} patients checked, {created} alerts created")


if __name__ == "__main__":
    asyncio.run(main())
