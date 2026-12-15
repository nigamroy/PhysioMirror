"""Shared fixtures: tmp-path settings, MockAnalyzer, TestClient, clip synth."""

from __future__ import annotations

import json
from collections.abc import Iterator
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

from analysis.api import create_app
from analysis.config import Settings
from analysis.pose import MockAnalyzer

FRAME_SIZE = (320, 240)  # (width, height)


def make_settings(tmp_path: Path, **overrides: object) -> Settings:
    """Settings rooted under ``tmp_path`` with safe, enabled defaults."""
    base: dict[str, object] = {
        "enabled": True,
        "storage_dir": tmp_path / "clips",
        "report_dir": tmp_path / "reports",
        "audit_log": tmp_path / "consents.jsonl",
        "video_retention_seconds": 0,
        "analyzer_backend": "mock",
    }
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


def write_clip(
    path: Path, n_frames: int = 40, fps: float = 30.0, size: tuple[int, int] = FRAME_SIZE
) -> Path:
    """Synthesize a tiny mp4 of a squatting stick figure (mp4v codec)."""
    w, h = size
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter.fourcc(*"mp4v"), fps, size)
    assert writer.isOpened(), "cv2.VideoWriter failed to open output"
    for i in range(n_frames):
        frame = np.zeros((h, w, 3), dtype=np.uint8)
        bend = int(40 * (1 - np.cos(2 * np.pi * i / 20)) / 2)  # 0..40px knee bend
        cx = w // 2
        cv2.circle(frame, (cx, 40), 12, (200, 200, 200), -1)  # head
        cv2.line(frame, (cx, 55), (cx, 130), (255, 255, 255), 4)  # torso
        cv2.line(frame, (cx - 25, 70), (cx + 25, 70), (255, 255, 255), 3)  # arms
        for dx in (-15, 15):  # legs: hip -> knee -> ankle
            knee = (cx + dx, 130 + 40 - bend // 2)
            ankle = (cx + dx + bend, 130 + 80)
            cv2.line(frame, (cx, 130), knee, (255, 255, 255), 3)
            cv2.line(frame, knee, ankle, (255, 255, 255), 3)
        writer.write(frame)
    writer.release()
    return path


@pytest.fixture()
def settings(tmp_path: Path) -> Settings:
    return make_settings(tmp_path)


@pytest.fixture()
def analyzer() -> MockAnalyzer:
    return MockAnalyzer(period_frames=10)


@pytest.fixture()
def client(settings: Settings, analyzer: MockAnalyzer) -> Iterator[TestClient]:
    app = create_app(settings, analyzer)
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture()
def clip_bytes(tmp_path: Path) -> bytes:
    return write_clip(tmp_path / "clip.mp4").read_bytes()


def audit_entries(settings: Settings) -> list[dict[str, str]]:
    if not settings.audit_log.is_file():
        return []
    return [
        json.loads(line)
        for line in settings.audit_log.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
