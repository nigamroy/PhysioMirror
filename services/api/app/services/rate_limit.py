"""In-memory sliding-window rate limiter for the auth endpoints.

Prototype limitation: state lives in process memory (``app.state``), so
limits are exact only for a single process — the deployed container runs
one. A multi-replica deployment would need a shared store (e.g. Redis) to
enforce the same limits globally. Counters reset on restart; that is
acceptable for a credential-stuffing deterrent on a research prototype.
"""

import time
from collections import deque

from fastapi import HTTPException, Request, status

from app.config import get_settings


class SlidingWindowRateLimiter:
    """Per-key sliding-window counter backed by monotonic timestamps."""

    def __init__(self) -> None:
        self._hits: dict[str, deque[float]] = {}

    def hit(self, key: str, *, limit: int, window_seconds: int) -> int | None:
        """Record one attempt for ``key``.

        Returns the Retry-After seconds when the attempt exceeds ``limit``
        inside ``window_seconds``, else ``None``. Over-limit attempts are
        not added to the window.
        """
        now = time.monotonic()
        hits = self._hits.setdefault(key, deque())
        while hits and hits[0] <= now - window_seconds:
            hits.popleft()
        if len(hits) >= limit:
            return max(1, int(window_seconds - (now - hits[0])) + 1)
        hits.append(now)
        return None


async def auth_rate_limit(request: Request) -> None:
    """Dependency on ``POST /auth/login`` and ``POST /auth/register`` —
    raises 429 + ``Retry-After`` once an IP exceeds
    ``AUTH_RATE_LIMIT_ATTEMPTS`` inside ``AUTH_RATE_LIMIT_WINDOW_SECONDS``.
    A non-positive attempt limit disables the check (used by tests/tools).
    """
    settings = get_settings()
    limit = settings.auth_rate_limit_attempts
    if limit <= 0:
        return
    limiter: SlidingWindowRateLimiter = request.app.state.auth_rate_limiter
    # Behind the routing Worker the container sees the proxy's IP; per-IP
    # buckets are best-effort either way (documented prototype limitation).
    ip = request.client.host if request.client is not None else "unknown"
    retry_after = limiter.hit(
        ip,
        limit=limit,
        window_seconds=settings.auth_rate_limit_window_seconds,
    )
    if retry_after is not None:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many attempts — try again later",
            headers={"Retry-After": str(retry_after)},
        )
