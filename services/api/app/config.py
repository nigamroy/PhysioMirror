"""Application settings for the PhysioMirror API.

This is a research prototype; the data model arrives in a later phase.
Settings are read from environment variables (see ``.env.example``) and fall
back to development-safe defaults so the app and tooling (e.g. Alembic) are
importable with no environment configured.
"""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime configuration loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "postgresql+psycopg://rehabcoach:rehabcoach@localhost:5432/rehabcoach"
    app_env: str = "development"
    jwt_secret_key: str = "change-me-in-production"
    cors_origins: str = "http://localhost:3000,http://localhost:5173"

    # Auth tokens: short-lived access JWT + rotating refresh JWT persisted in
    # the ``refresh_tokens`` table (revocable).
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 30
    refresh_token_expire_days: int = 7

    # Auth rate limit: max attempts per client IP on POST /auth/login and
    # POST /auth/register inside the window (in-memory sliding window —
    # per-process only, see app/services/rate_limit.py). A non-positive
    # attempt count disables the check.
    auth_rate_limit_attempts: int = 10
    auth_rate_limit_window_seconds: int = 300

    # Server-side alert-rule thresholds (evaluated on ingest).
    safety_violation_threshold: int = 3
    inactivity_alert_days: int = 2

    # DPDP retention for session_recording rows (raw landmark sequences) —
    # expires_at defaults to upload time + this many days; expired rows read
    # as 404 and are deleted by POST /admin/purge-recordings.
    recording_retention_days: int = 90

    # Workers AI REST credentials for the /api/v1/ai/* endpoints. Both must
    # be set for AI calls; when empty the endpoints surface `ai_unavailable`.
    # Real values come from env vars only — never commit them.
    cf_account_id: str = ""
    cf_ai_api_token: str = ""
    # Base URL for Workers AI calls. In the container deployment this points
    # at the routing Worker's internal proxy (which holds the real `AI`
    # binding and validates the bearer against the same CF_AI_API_TOKEN
    # shared secret); locally it defaults to the public REST API.
    cf_ai_base_url: str = "https://api.cloudflare.com/client/v4"

    @property
    def cors_origins_list(self) -> list[str]:
        """Parse the comma-separated ``CORS_ORIGINS`` string into a list."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]


@lru_cache
def get_settings() -> Settings:
    """Return a cached :class:`Settings` instance."""
    return Settings()
