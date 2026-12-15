"""Retention reaper.

When ``Settings.video_retention_seconds > 0`` a processed clip is kept for
that many seconds; the worker drops a ``<clip_id>.delete_after`` sidecar
(JSON: ``{"video": <name>, "delete_after": <epoch>}``) next to the staged
video. :func:`reap_expired_clips` deletes every expired clip plus its
sidecar. In production this runs on a schedule (cron / task queue); the
``POST /admin/cleanup`` endpoint invokes the same routine on demand.
"""

from __future__ import annotations

import json
import logging
import time
from pathlib import Path

from analysis.config import Settings

logger = logging.getLogger(__name__)

SIDECAR_SUFFIX = ".delete_after"


def schedule_deletion(video_path: Path, retention_seconds: int) -> Path | None:
    """Apply the retention policy to a processed clip.

    ``retention_seconds == 0`` deletes the video immediately and returns
    ``None``; otherwise a ``.delete_after`` sidecar is written and its path
    returned. Deletion is unconditional in the ``0`` case — the video must
    not outlive its analysis job.
    """
    if retention_seconds <= 0:
        video_path.unlink(missing_ok=True)
        return None
    sidecar = video_path.with_name(video_path.stem + SIDECAR_SUFFIX)
    payload = {
        "video": video_path.name,
        "delete_after": time.time() + retention_seconds,
    }
    sidecar.write_text(json.dumps(payload), encoding="utf-8")
    return sidecar


def reap_expired_clips(settings: Settings, now: float | None = None) -> list[str]:
    """Delete all staged clips whose retention window has elapsed.

    Returns the list of deleted clip ids. Orphaned sidecars whose video is
    already gone are removed too.
    """
    now = time.time() if now is None else now
    deleted: list[str] = []
    storage = settings.storage_dir
    if not storage.is_dir():
        return deleted
    for sidecar in sorted(storage.glob(f"*{SIDECAR_SUFFIX}")):
        try:
            payload = json.loads(sidecar.read_text(encoding="utf-8"))
            delete_after = float(payload["delete_after"])
            video_name = str(payload["video"])
        except (OSError, ValueError, KeyError, TypeError):
            logger.warning("discarding malformed retention sidecar %s", sidecar.name)
            sidecar.unlink(missing_ok=True)
            continue
        if now < delete_after:
            continue
        video = storage / video_name
        if video.parent != storage or video.name != video_name:
            # Refuse anything that isn't a plain file inside storage_dir.
            sidecar.unlink(missing_ok=True)
            continue
        video.unlink(missing_ok=True)
        sidecar.unlink(missing_ok=True)
        deleted.append(video.stem)
    return deleted
