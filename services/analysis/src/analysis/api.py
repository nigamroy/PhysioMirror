"""HTTP API for the consented exercise-clip analysis service.

Endpoints
---------
- ``GET  /health`` — liveness + enabled flag.
- ``POST /clips`` — multipart upload (``file`` + ``consent_token``).
  Validates consent presence, extension and size, records a hashed consent
  audit line, processes the clip synchronously, applies the retention
  policy, and returns the report summary.
- ``GET  /clips/{clip_id}/report`` — the persisted joint-angle report.
- ``POST /admin/cleanup`` — run the retention reaper on demand (production
  would schedule it; see README).

Consent model
-------------
For this standalone service any non-empty ``consent_token`` string is
treated as proof of consent and recorded as a SHA-256 hash. Real
validation against the main API's ``consents`` table is a Phase-7
integration task documented in the README.
"""

from __future__ import annotations

import re
import uuid
from typing import Annotated, Any

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import JSONResponse

from analysis.audit import record_consent
from analysis.cleanup import reap_expired_clips
from analysis.config import Settings, get_settings
from analysis.pose import PoseAnalyzer, build_analyzer
from analysis.worker import (
    ClipNotFoundError,
    UndecodableClipError,
    load_report,
    process_clip,
)

CLIP_ID_PATTERN = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_UPLOAD_CHUNK = 1024 * 1024  # 1 MiB


def create_app(settings: Settings | None = None, analyzer: PoseAnalyzer | None = None) -> FastAPI:
    """Build the FastAPI app with injectable settings/analyzer (tests)."""
    settings = settings or get_settings()
    if analyzer is None:
        analyzer = build_analyzer(settings.analyzer_backend, settings.rtmlib_mode)

    app = FastAPI(title="physiomirror-analysis", version="0.1.0")
    app.state.settings = settings
    app.state.analyzer = analyzer

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {
            "status": "ok",
            "enabled": settings.enabled,
            "analyzer": analyzer.name,
        }

    @app.post("/clips", status_code=201)
    async def upload_clip(
        file: Annotated[UploadFile, File()],
        consent_token: Annotated[str, Form()],
    ) -> JSONResponse:
        if not settings.enabled:
            raise HTTPException(503, "analysis worker is disabled")
        if not consent_token.strip():
            raise HTTPException(400, "consent_token must be a non-empty string")

        suffix = ""
        if file.filename and "." in file.filename:
            suffix = "." + file.filename.rsplit(".", 1)[-1].lower()
        if suffix not in settings.allowed_extensions:
            raise HTTPException(
                415,
                f"unsupported file type {suffix or '<none>'!r}; "
                f"allowed: {sorted(settings.allowed_extensions)}",
            )

        clip_id = uuid.uuid4().hex
        settings.storage_dir.mkdir(parents=True, exist_ok=True)
        video_path = settings.storage_dir / f"{clip_id}{suffix}"
        try:
            size = 0
            try:
                with video_path.open("wb") as out:
                    while chunk := await file.read(_UPLOAD_CHUNK):
                        size += len(chunk)
                        if size > settings.max_upload_bytes:
                            raise HTTPException(
                                413,
                                f"clip exceeds {settings.max_upload_bytes}-byte upload cap",
                            )
                        out.write(chunk)
            except BaseException:
                video_path.unlink(missing_ok=True)  # drop partial upload
                raise
            if size == 0:
                video_path.unlink(missing_ok=True)
                raise HTTPException(422, "empty upload")

            # Audit line first: consent is recorded before any processing.
            token_hash = record_consent(settings.audit_log, clip_id, consent_token)

            try:
                process_clip(
                    clip_id,
                    analyzer=analyzer,
                    settings=settings,
                    consent_token_sha256=token_hash,
                )
            except UndecodableClipError as exc:
                raise HTTPException(422, str(exc)) from exc
            except ClipNotFoundError as exc:  # pragma: no cover - defensive
                raise HTTPException(500, "staged clip vanished") from exc

            report = load_report(clip_id, settings)
            if report is None:  # pragma: no cover - defensive
                raise HTTPException(500, "report was not persisted")
            return JSONResponse(
                status_code=201,
                content={
                    "clip_id": clip_id,
                    "report_url": f"/clips/{clip_id}/report",
                    "analyzer": report["analyzer"],
                    "frame_count": report["frame_count"],
                    "fps": report["fps"],
                    "summary": report["summary"],
                },
            )
        finally:
            await file.close()

    @app.get("/clips/{clip_id}/report")
    def get_report(clip_id: str) -> dict[str, Any]:
        if not CLIP_ID_PATTERN.match(clip_id):
            raise HTTPException(400, "invalid clip id")
        report = load_report(clip_id, settings)
        if report is None:
            raise HTTPException(404, "report not found")
        return report

    @app.post("/admin/cleanup")
    def cleanup() -> dict[str, Any]:
        deleted = reap_expired_clips(settings)
        return {"deleted_clip_ids": deleted, "deleted_count": len(deleted)}

    return app


app = create_app()
