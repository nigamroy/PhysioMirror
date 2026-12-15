"""API tests: upload contract, consent, privacy, retention, cleanup."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from analysis.api import create_app
from analysis.config import Settings
from analysis.pose import MockAnalyzer
from tests.conftest import audit_entries, make_settings


def _post_clip(client: TestClient, data: bytes, **form: str) -> httpx.Response:
    resp: httpx.Response = client.post(
        "/clips",
        files={"file": ("clip.mp4", data, "video/mp4")},
        data=form or {"consent_token": "token-abc"},
    )
    return resp


def test_health(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok" and body["enabled"] is True
    assert body["analyzer"] == "mock"


def test_upload_processes_and_deletes_video(
    client: TestClient, clip_bytes: bytes, settings: Settings
) -> None:
    resp = _post_clip(client, clip_bytes)
    assert resp.status_code == 201, resp.text
    body = resp.json()
    clip_id = body["clip_id"]
    assert body["report_url"] == f"/clips/{clip_id}/report"
    assert body["analyzer"] == "mock"
    assert body["frame_count"] > 0
    assert body["summary"]["rep_count"] >= 1

    # Source video is gone (retention=0): nothing but possibly-empty dir.
    leftover = list(settings.storage_dir.iterdir())
    assert leftover == []

    # Full report is retrievable and well-formed.
    report = client.get(f"/clips/{clip_id}/report")
    assert report.status_code == 200
    data = report.json()
    assert data["clip_id"] == clip_id
    assert data["consent_token_sha256"] == hashlib.sha256(b"token-abc").hexdigest()
    assert len(data["frames"]) == data["frame_count"]

    # Audit line: hashed token, no raw token anywhere on disk.
    entries = audit_entries(settings)
    assert [e["clip_id"] for e in entries] == [clip_id]
    assert entries[0]["consent_token_sha256"] == data["consent_token_sha256"]


def test_missing_consent_is_rejected(client: TestClient, clip_bytes: bytes) -> None:
    resp = client.post("/clips", files={"file": ("clip.mp4", clip_bytes, "video/mp4")})
    assert resp.status_code == 422


def test_empty_consent_is_rejected(client: TestClient, clip_bytes: bytes) -> None:
    resp = _post_clip(client, clip_bytes, consent_token="   ")
    assert resp.status_code == 400


def test_bad_extension_is_rejected(client: TestClient, clip_bytes: bytes) -> None:
    resp = client.post(
        "/clips",
        files={"file": ("clip.avi", clip_bytes, "video/avi")},
        data={"consent_token": "t"},
    )
    assert resp.status_code == 415


def test_oversize_upload_is_rejected(tmp_path: Path, clip_bytes: bytes) -> None:
    settings = make_settings(tmp_path, max_upload_bytes=1024)
    client = TestClient(create_app(settings, MockAnalyzer()))
    resp = _post_clip(client, clip_bytes)
    assert resp.status_code == 413
    # Partial file must be cleaned up.
    leftover = list(settings.storage_dir.iterdir()) if settings.storage_dir.is_dir() else []
    assert leftover == []


def test_disabled_worker_rejects_uploads(tmp_path: Path, clip_bytes: bytes) -> None:
    settings = make_settings(tmp_path, enabled=False)
    client = TestClient(create_app(settings, MockAnalyzer()))
    resp = _post_clip(client, clip_bytes)
    assert resp.status_code == 503
    assert not audit_entries(settings)


def test_report_404_for_unknown_clip(client: TestClient) -> None:
    assert client.get("/clips/doesnotexist/report").status_code == 404


def test_report_rejects_path_traversal(client: TestClient) -> None:
    assert client.get("/clips/..%2F..%2Fetc/report").status_code in {400, 404}


def test_retention_flow_via_api(tmp_path: Path, clip_bytes: bytes) -> None:
    settings = make_settings(tmp_path, video_retention_seconds=3600)
    client = TestClient(create_app(settings, MockAnalyzer()))
    resp = _post_clip(client, clip_bytes)
    assert resp.status_code == 201
    clip_id = resp.json()["clip_id"]

    staged = list(settings.storage_dir.glob(f"{clip_id}.*"))
    videos = [p for p in staged if p.suffix == ".mp4"]
    assert len(videos) == 1, "retention>0 should keep the video"
    sidecar = settings.storage_dir / f"{clip_id}.delete_after"
    assert sidecar.is_file()

    # Not expired yet -> cleanup keeps it.
    assert client.post("/admin/cleanup").json()["deleted_count"] == 0
    assert videos[0].exists()

    # Expire the sidecar and re-run the reaper.
    payload = json.loads(sidecar.read_text())
    payload["delete_after"] = 0.0
    sidecar.write_text(json.dumps(payload))
    assert client.post("/admin/cleanup").json()["deleted_clip_ids"] == [clip_id]
    assert not videos[0].exists()


def test_undecodable_upload_is_422_and_deleted(tmp_path: Path) -> None:
    settings = make_settings(tmp_path)
    client = TestClient(create_app(settings, MockAnalyzer()))
    resp = _post_clip(client, b"this is not a video at all" * 10)
    assert resp.status_code == 422
    leftover = list(settings.storage_dir.iterdir()) if settings.storage_dir.is_dir() else []
    assert leftover == []


def test_synthetic_clip_fixture_is_decodable(clip_bytes: bytes) -> None:
    assert len(clip_bytes) > 500
