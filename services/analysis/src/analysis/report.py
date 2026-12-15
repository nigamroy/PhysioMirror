"""Joint-angle geometry and report assembly.

Pure functions over :class:`~analysis.pose.FramePose` sequences — no I/O,
no model code. Keypoints use the COCO-17 layout defined in
:mod:`analysis.pose`.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from analysis.pose import KPT, FramePose

# Minimum per-keypoint confidence for a joint angle to be reported.
SCORE_THRESHOLD = 0.3

# Joint -> (proximal, vertex, distal) COCO-17 keypoint names. The reported
# angle is the interior angle at the vertex, in degrees (180 = straight).
JOINTS: dict[str, tuple[str, str, str]] = {
    "knee_left": ("left_hip", "left_knee", "left_ankle"),
    "knee_right": ("right_hip", "right_knee", "right_ankle"),
    "hip_left": ("left_shoulder", "left_hip", "left_knee"),
    "hip_right": ("right_shoulder", "right_hip", "right_knee"),
    "elbow_left": ("left_shoulder", "left_elbow", "left_wrist"),
    "elbow_right": ("right_shoulder", "right_elbow", "right_wrist"),
}


def angle_degrees(a: np.ndarray, vertex: np.ndarray, b: np.ndarray) -> float:
    """Interior angle at ``vertex`` between points ``a`` and ``b``, degrees."""
    v1 = a - vertex
    v2 = b - vertex
    denom = float(np.linalg.norm(v1) * np.linalg.norm(v2))
    if denom == 0.0:
        return math.nan
    cos = float(np.dot(v1, v2) / denom)
    return math.degrees(math.acos(max(-1.0, min(1.0, cos))))


def frame_angles(pose: FramePose) -> dict[str, float | None]:
    """Compute all joint angles for one frame.

    Returns ``None`` for a joint when the frame has no detection or any of
    its three keypoints falls below ``SCORE_THRESHOLD``.
    """
    angles: dict[str, float | None] = {}
    for joint, (p_name, v_name, d_name) in JOINTS.items():
        i, j, k = KPT[p_name], KPT[v_name], KPT[d_name]
        if (
            not pose.detected
            or min(pose.scores[i], pose.scores[j], pose.scores[k]) < SCORE_THRESHOLD
        ):
            angles[joint] = None
            continue
        value = angle_degrees(pose.keypoints[i], pose.keypoints[j], pose.keypoints[k])
        angles[joint] = None if math.isnan(value) else round(value, 2)
    return angles


def _filled(series: list[float | None]) -> list[float] | None:
    """Linear-interpolate ``None`` gaps; return None if the series is empty."""
    n = len(series)
    values = [np.nan if v is None else float(v) for v in series]
    xs = np.arange(n, dtype=np.float64)
    mask = np.array([not math.isnan(v) for v in values])
    if mask.sum() < 3:
        return None
    arr = np.interp(xs, xs[mask], np.array(values)[mask])
    return [float(v) for v in arr]


def _smooth(series: list[float], window: int = 3) -> list[float]:
    """Centered moving average with edge clamping."""
    if len(series) <= window:
        return list(series)
    half = window // 2
    out: list[float] = []
    for i in range(len(series)):
        lo, hi = max(0, i - half), min(len(series), i + half + 1)
        out.append(sum(series[lo:hi]) / (hi - lo))
    return out


def _rep_peaks(series: list[float], min_distance: int) -> list[int]:
    """Indices of prominent flexion minima (deep, well-separated dips).

    A dip qualifies when it is a local minimum, sits at least
    ``min_distance`` from the previous accepted dip, and drops below
    ``median - 0.25 * range`` so jitter cannot count as a rep.
    """
    if len(series) < 5:
        return []
    lo, hi = min(series), max(series)
    rng = hi - lo
    if rng < 5.0:  # less than 5 degrees of movement: no exercise cycle
        return []
    median = float(np.median(np.asarray(series)))
    cutoff = median - 0.25 * rng
    peaks: list[int] = []
    for i in range(1, len(series) - 1):
        if (
            series[i] < cutoff
            and series[i] <= series[i - 1]
            and series[i] < series[i + 1]
            and (not peaks or i - peaks[-1] >= min_distance)
        ):
            peaks.append(i)
    return peaks


def summarize(per_frame: list[dict[str, float | None]], fps: float) -> dict[str, Any]:
    """Aggregate per-frame angles into peaks, ROM, and rep-like cycles."""
    joints: dict[str, dict[str, float | int | None]] = {}
    best_joint: str | None = None
    best_rom = -1.0
    best_series: list[float] | None = None

    for joint in JOINTS:
        raw = [f[joint] for f in per_frame]
        valid = [v for v in raw if v is not None]
        if not valid:
            joints[joint] = {"peak": None, "min": None, "rom": None, "coverage": 0.0}
            continue
        rom = max(valid) - min(valid)
        coverage = len(valid) / len(raw)
        joints[joint] = {
            "peak": round(max(valid), 2),
            "min": round(min(valid), 2),
            "rom": round(rom, 2),
            "coverage": round(coverage, 3),
        }
        # Primary joint: largest ROM among joints seen in most frames.
        if coverage >= 0.5 and rom > best_rom:
            best_rom = rom
            best_joint = joint
            best_series = _filled(raw)

    reps: list[int] = []
    if best_series is not None:
        smoothed = _smooth(best_series)
        min_distance = max(3, int(round(fps * 0.3))) if fps > 0 else 3
        reps = _rep_peaks(smoothed, min_distance)

    return {
        "joints": joints,
        "primary_joint": best_joint,
        "rep_count": len(reps),
        "rep_peak_frames": reps,
    }


def build_report(
    clip_id: str,
    analyzer_name: str,
    poses: list[FramePose],
    fps: float,
    consent_token_sha256: str,
    created_at: str,
) -> dict[str, Any]:
    """Assemble the full JSON-serializable report for a processed clip."""
    frames: list[dict[str, Any]] = []
    for idx, pose in enumerate(poses):
        frames.append(
            {
                "index": idx,
                "timestamp_ms": round(idx * 1000.0 / fps, 1) if fps > 0 else None,
                "confidence": round(pose.confidence, 4),
                "angles": frame_angles(pose),
            }
        )
    per_frame = [f["angles"] for f in frames]
    return {
        "clip_id": clip_id,
        "schema_version": 1,
        "analyzer": analyzer_name,
        "keypoint_format": "coco17",
        "frame_count": len(poses),
        "fps": round(fps, 3),
        "duration_s": round(len(poses) / fps, 3) if fps > 0 else None,
        "created_at": created_at,
        "consent_token_sha256": consent_token_sha256,
        "frames": frames,
        "summary": summarize(per_frame, fps),
    }
