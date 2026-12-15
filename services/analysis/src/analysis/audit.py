"""Consent audit trail.

Every accepted upload appends one JSON line to ``Settings.audit_log``
(``consents.jsonl`` by default). Only the SHA-256 hash of the consent
token is stored — never the raw token.
"""

from __future__ import annotations

import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path


def hash_consent_token(token: str) -> str:
    """SHA-256 hex digest of a consent token."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def record_consent(audit_log: Path, clip_id: str, consent_token: str) -> str:
    """Append a consent audit line; returns the token's SHA-256 hash."""
    audit_log.parent.mkdir(parents=True, exist_ok=True)
    entry = {
        "clip_id": clip_id,
        "consent_token_sha256": hash_consent_token(consent_token),
        "timestamp": datetime.now(UTC).isoformat(),
    }
    with audit_log.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, separators=(",", ":")) + "\n")
    return entry["consent_token_sha256"]
