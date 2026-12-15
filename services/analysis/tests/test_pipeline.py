"""Pipeline tests: geometry, mock analyzer, report, deletion contract."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import numpy as np
import pytest

from analysis.audit import record_consent
from analysis.pose import KPT, FramePose, MockAnalyzer
from analysis.report import angle_degrees, build_report, frame_angles, summarize
from analysis.worker import (
    ClipNotFoundError,
    decode_frames,
    process_clip,
)
from tests.conftest import audit_entries, make_settings, write_clip


def _unit(*xy: float) -> np.ndarray:
    return np.asarray(xy, dtype=np.float64)


def test_angle_degrees_straight_and_right() -> None:
    vertex = _unit(0.0, 0.0)
    assert angle_degrees(_unit(0.0, -1.0), vertex, _unit(0.0, 1.0)) == pytest.approx(180.0)
    assert angle_degrees(_unit(1.0, 0.0), vertex, _unit(0.0, 1.0)) == pytest.approx(90.0)
    assert angle_degrees(_unit(1.0, 0.0), vertex, _unit(1.0, 1.0)) == pytest.approx(45.0)


def test_angle_degrees_degenerate_is_nan() -> None:
    assert np.isnan(angle_degrees(_unit(0.0, 0.0), _unit(0.0, 0.0), _unit(1.0, 1.0)))


def test_mock_analyzer_is_deterministic() -> None:
    frame = np.zeros((240, 320, 3), dtype=np.uint8)
    a, b = MockAnalyzer(period_frames=10), MockAnalyzer(period_frames=10)
    pa, pb = a.predict(frame, 3), b.predict(frame, 3)
    assert pa.detected and pb.detected
    np.testing.assert_array_equal(pa.keypoints, pb.keypoints)
    np.testing.assert_array_equal(pa.scores, pb.scores)


def test_mock_analyzer_knee_oscillates() -> None:
    analyzer = MockAnalyzer(period_frames=10)
    frame = np.zeros((240, 320, 3), dtype=np.uint8)
    knees = [frame_angles(analyzer.predict(frame, i))["knee_left"] for i in range(10)]
    assert all(v is not None for v in knees)
    valid = [v for v in knees if v is not None]
    assert min(valid) < 120.0 and max(valid) > 150.0


def test_frame_angles_low_confidence_is_none() -> None:
    pose = FramePose(
        detected=True,
        keypoints=np.zeros((17, 2)),
        scores=np.zeros(17),
    )
    assert all(v is None for v in frame_angles(pose).values())


def test_report_structure_and_reps(tmp_path: Path) -> None:
    analyzer = MockAnalyzer(period_frames=10)
    frame = np.zeros((240, 320, 3), dtype=np.uint8)
    poses = [analyzer.predict(frame, i) for i in range(60)]
    report = build_report(
        clip_id="clip-test",
        analyzer_name=analyzer.name,
        poses=poses,
        fps=30.0,
        consent_token_sha256="x" * 64,
        created_at="2026-01-01T00:00:00+00:00",
    )
    assert report["schema_version"] == 1
    assert report["keypoint_format"] == "coco17"
    assert report["frame_count"] == 60
    assert len(report["frames"]) == 60
    first = report["frames"][0]
    assert set(first["angles"]) == {
        "knee_left",
        "knee_right",
        "hip_left",
        "hip_right",
        "elbow_left",
        "elbow_right",
    }
    summary = report["summary"]
    assert summary["primary_joint"] in {"knee_left", "knee_right"}
    assert summary["rep_count"] >= 4  # 6 periods -> ~5-6 dips
    joints = summary["joints"]
    assert joints["knee_left"]["rom"] > 40.0
    assert joints["hip_left"]["coverage"] == 1.0


def test_summarize_static_pose_has_no_reps() -> None:
    others = ("knee_right", "hip_left", "hip_right", "elbow_left", "elbow_right")
    per_frame = [{"knee_left": 170.0, **{j: None for j in others}} for _ in range(30)]
    summary = summarize(per_frame, fps=30.0)
    assert summary["rep_count"] == 0


def test_decode_frames_roundtrip(tmp_path: Path) -> None:
    path = write_clip(tmp_path / "clip.mp4", n_frames=25, fps=15.0)
    frames, fps = decode_frames(path, max_frames=100)
    assert len(frames) == 25
    assert fps == pytest.approx(15.0)
    capped, _ = decode_frames(path, max_frames=5)
    assert len(capped) == 5


def test_process_clip_writes_report_and_deletes_video(
    tmp_path: Path,
) -> None:
    settings = make_settings(tmp_path)
    settings.storage_dir.mkdir(parents=True)
    video = write_clip(settings.storage_dir / "abc123.mp4", n_frames=30)
    report_path = process_clip(
        "abc123",
        analyzer=MockAnalyzer(period_frames=10),
        settings=settings,
        consent_token_sha256="f" * 64,
    )
    assert report_path.is_file()
    report = json.loads(report_path.read_text())
    assert report["clip_id"] == "abc123"
    assert report["consent_token_sha256"] == "f" * 64
    assert not video.exists(), "video must be deleted when retention is 0"
    assert not (settings.storage_dir / "abc123.delete_after").exists()


def test_process_clip_retention_keeps_then_reaps(tmp_path: Path) -> None:
    settings = make_settings(tmp_path, video_retention_seconds=3600)
    settings.storage_dir.mkdir(parents=True)
    video = write_clip(settings.storage_dir / "keep1.mp4", n_frames=20)
    process_clip("keep1", analyzer=MockAnalyzer(), settings=settings)
    assert video.exists(), "retention>0 must keep the video until cleanup"
    sidecar = settings.storage_dir / "keep1.delete_after"
    assert sidecar.is_file()

    from analysis.cleanup import reap_expired_clips

    # Not yet expired.
    assert reap_expired_clips(settings) == []
    assert video.exists()

    # Force expiry, then reap.
    payload = json.loads(sidecar.read_text())
    payload["delete_after"] = 0.0
    sidecar.write_text(json.dumps(payload))
    assert reap_expired_clips(settings) == ["keep1"]
    assert not video.exists()
    assert not sidecar.exists()


def test_process_clip_deletes_video_even_on_failure(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    settings.storage_dir.mkdir(parents=True)
    video = write_clip(settings.storage_dir / "bad1.mp4", n_frames=10)

    class Boom:
        @property
        def name(self) -> str:
            return "boom"

        def predict(self, frame: np.ndarray, frame_index: int) -> FramePose:
            raise RuntimeError("inference exploded")

    with pytest.raises(RuntimeError):
        process_clip("bad1", analyzer=Boom(), settings=settings)
    assert not video.exists(), "video must be deleted even when analysis fails"


def test_process_clip_missing_clip(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    settings.storage_dir.mkdir(parents=True)
    with pytest.raises(ClipNotFoundError):
        process_clip("nope", analyzer=MockAnalyzer(), settings=settings)


def test_consent_audit_hashes_token(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    token_hash = record_consent(settings.audit_log, "c1", "secret-token")
    assert token_hash == hashlib.sha256(b"secret-token").hexdigest()
    entries = audit_entries(settings)
    assert len(entries) == 1
    assert entries[0]["clip_id"] == "c1"
    assert entries[0]["consent_token_sha256"] == token_hash
    assert "secret-token" not in settings.audit_log.read_text()


def test_keypoint_layout() -> None:
    assert KPT["left_knee"] == 13 and KPT["right_ankle"] == 16
