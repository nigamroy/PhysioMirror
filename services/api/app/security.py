"""Password hashing and JWT helpers.

- Passwords: argon2 via ``pwdlib`` (``PasswordHash.recommended()``).
- Access tokens: JWT, 30 min, ``type="access"``.
- Refresh tokens: JWT, 7 days, ``type="refresh"`` with a ``jti`` that matches
  a ``refresh_tokens`` row — refresh rotates (old row revoked, new row
  issued) and logout revokes, so refresh tokens are revocable server-side.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import jwt
from pwdlib import PasswordHash

from app.config import get_settings

_password_hash = PasswordHash.recommended()


def hash_password(password: str) -> str:
    """Hash a plaintext password with argon2."""
    return _password_hash.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    """Return True when ``password`` matches the stored hash."""
    return _password_hash.verify(password, password_hash)


def _encode(payload: dict[str, Any]) -> str:
    settings = get_settings()
    return jwt.encode(payload, settings.jwt_secret_key, algorithm=settings.jwt_algorithm)


def create_access_token(user_id: uuid.UUID, role: str) -> str:
    """Mint a short-lived access token."""
    settings = get_settings()
    now = datetime.now(UTC)
    return _encode(
        {
            "sub": str(user_id),
            "role": role,
            "type": "access",
            "jti": str(uuid.uuid4()),
            "iat": now,
            "exp": now + timedelta(minutes=settings.access_token_expire_minutes),
        }
    )


def create_refresh_token(user_id: uuid.UUID, token_id: uuid.UUID) -> str:
    """Mint a refresh token whose ``jti`` equals the ``refresh_tokens`` row id."""
    settings = get_settings()
    now = datetime.now(UTC)
    return _encode(
        {
            "sub": str(user_id),
            "type": "refresh",
            "jti": str(token_id),
            "iat": now,
            "exp": now + timedelta(days=settings.refresh_token_expire_days),
        }
    )


def decode_token(token: str) -> dict[str, Any]:
    """Decode and verify a JWT; raises ``jwt.PyJWTError`` subclasses on failure."""
    settings = get_settings()
    decoded = jwt.decode(token, settings.jwt_secret_key, algorithms=[settings.jwt_algorithm])
    if not isinstance(decoded, dict):
        raise jwt.InvalidTokenError("unexpected payload type")
    return decoded


def as_utc(value: datetime) -> datetime:
    """Normalize a possibly-naive datetime (SQLite) to aware UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)
