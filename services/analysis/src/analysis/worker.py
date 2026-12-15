"""Analysis worker: decode a consented clip, run pose analysis, emit a report.

Privacy contract
----------------
- A clip is processed **only** when the caller has recorded explicit,
  opt-in consent for analysis (the API layer writes a hashed audit line
  before invoking this worker).
- After processing completes — success **or** failure — the video file is
  deleted. Retention is governed by ``Settings.video_retention_seconds``
  and defaults to ``0`` — delete immediately.
- The worker produces joint-angle reports only; it never stores raw
  frames, thumbnails, or derived imagery. Frames live only in memory for
  the duration of the call. Nothing containing clip content is logged.
"""

from __future__ import annotations

import json
import logging
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import cv2
import numpy as np
import numpy.typing as npt

from analysis.cleanup import schedule_deletion
from analysis.config import Settings, get_settings
from analysis.pose import FramePose, PoseAnalyzer, build_analyzer
from analysis.report import build_report

logger = logging.getLogger(__name__)


class ClipNotFoundError(FileNotFoundError):
    """No staged video found for the given clip id."""


class UndecodableClipError(ValueError):
    """The staged file could not be decoded as video."""


def find_staged_clip(clip_id: str, settings: Settings) -> Path:
    """Locate the staged video for ``clip_id`` inside ``storage_dir``."""
    for ext in settings.allowed_extensions:
        candidate = settings.storage_dir / f"{clip_id}{ext}"
        if candidate.is_file():
            return candidate
    raise ClipNotFoundError(f"no staged clip for id {clip_id!r}")


def decode_frames(video_path: Path, max_frames: int) -> tuple[list[npt.NDArray[np.uint8]], float]:
    """Decode up to ``max_frames`` BGR frames; returns (frames, fps)."""
    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        cap.release()
        raise UndecodableClipError(f"cannot decode {video_path.name!r} as video")
    try:
        fps = float(cap.get(cv2.CAP_PROP_FPS)) or 0.0
        frames: list[npt.NDArray[np.uint8]] = []
        while len(frames) < max_frames:
            ok, frame = cap.read()
            if not ok or frame is None:
                break
            frames.append(np.asarray(frame, dtype=np.uint8))
    finally:
        cap.release()
    if not frames:
        raise UndecodableClipError(f"{video_path.name!r} decoded to zero frames")
    return frames, fps


def analyze_frames(frames: list[npt.NDArray[np.uint8]], analyzer: PoseAnalyzer) -> list[FramePose]:
    """Run the pose analyzer over decoded frames (in memory only)."""
    return [analyzer.predict(frame, idx) for idx, frame in enumerate(frames)]


def process_clip(
    clip_id: str,
    *,
    analyzer: PoseAnalyzer | None = None,
    settings: Settings | None = None,
    consent_token_sha256: str = "",
) -> Path:
    """Analyze a staged consented clip and persist a joint-angle report.

    The source video is deleted unconditionally once processing finishes
    unless ``Settings.video_retention_seconds > 0``, in which case a
    ``.delete_after`` sidecar schedules its removal by the reaper.

    Args:
        clip_id: Identifier of the staged clip inside ``storage_dir``.
        analyzer: Pose backend; built from ``settings`` when omitted.
        settings: Worker settings; loaded from the environment when omitted.
        consent_token_sha256: Hash of the consent token, copied into the
            report for audit correlation (never the raw token).

    Returns:
        Path of the written JSON report (``report_dir/<clip_id>.json``).
    """
    settings = settings or get_settings()
    if analyzer is None:
        analyzer = build_analyzer(settings.analyzer_backend, settings.rtmlib_mode)

    video_path = find_staged_clip(clip_id, settings)
    try:
        frames, fps = decode_frames(video_path, settings.max_frames)
        poses = analyze_frames(frames, analyzer)
        del frames  # frames never persist beyond the analysis lifetime
        report = build_report(
            clip_id=clip_id,
            analyzer_name=analyzer.name,
            poses=poses,
            fps=fps,
            consent_token_sha256=consent_token_sha256,
            created_at=datetime.now(UTC).isoformat(),
        )
        settings.report_dir.mkdir(parents=True, exist_ok=True)
        report_path = settings.report_dir / f"{clip_id}.json"
        report_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
        logger.info(
            "clip %s analyzed: %d frames, backend=%s",
            clip_id,
            report["frame_count"],
            analyzer.name,
        )
        return report_path
    finally:
        # Privacy contract: the video is deleted (now or scheduled) whether
        # processing succeeded or raised.
        schedule_deletion(video_path, settings.video_retention_seconds)


def load_report(clip_id: str, settings: Settings) -> dict[str, Any] | None:
    """Read a persisted report; ``None`` when it does not exist."""
    path = settings.report_dir / f"{clip_id}.json"
    if not path.is_file():
        return None
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data
