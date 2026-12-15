"""PhysioMirror API — application entrypoint.

Research prototype backend: JWT auth + RBAC over the spec section 7 data
model. Routers live under ``app/api/routes`` and are mounted at ``/api/v1``.
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.config import get_settings
from app.services.rate_limit import SlidingWindowRateLimiter


def create_app() -> FastAPI:
    """Application factory — builds and configures the FastAPI app."""
    settings = get_settings()

    app = FastAPI(title="PhysioMirror API")

    # Per-process auth-attempt limiter (see app/services/rate_limit.py for
    # the single-process limitation). Per-app so every test gets a fresh one.
    app.state.auth_rate_limiter = SlidingWindowRateLimiter()

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.get("/health", tags=["health"])
    def health() -> dict[str, str]:
        """Unversioned healthcheck used by container healthchecks (no DB)."""
        return {"status": "ok"}

    app.include_router(api_router, prefix="/api/v1")

    return app


app = create_app()
