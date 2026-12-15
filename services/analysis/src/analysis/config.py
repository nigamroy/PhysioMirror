"""Runtime configuration for the analysis worker.

All settings can be overridden via environment variables or a `.env` file
(see `.env.example`). The worker is disabled by default.
"""

from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Analysis worker settings.

    Attributes:
        enabled: Master switch. The worker must be explicitly enabled; it
            defaults to off so no video is ever processed unintentionally.
        storage_dir: Local directory where consented clips are staged for
            processing. Clips are removed from this directory after analysis.
        report_dir: Directory where joint-angle reports (JSON) are written.
            Reports contain angles and confidences only — never imagery.
        audit_log: Path of the append-only consent audit log (JSONL). Each
            accepted upload appends one line with the clip id and the
            SHA-256 hash of the consent token — never the raw token.
        video_retention_seconds: How long a clip may be retained after
            processing completes. ``0`` (the default) means delete
            immediately — the video must not outlive its analysis job.
        max_upload_bytes: Upload size cap. Clips are expected to be short
            (a few seconds of a single exercise), so the default is 50 MiB.
        max_frames: Safety bound on decoded frames per clip.
        allowed_extensions: Upload extensions accepted for analysis.
        analyzer_backend: ``"rtmlib"`` for real RTMPose inference (requires
            the ``pose`` extra and downloads ONNX weights on first use) or
            ``"mock"`` for a deterministic, weight-free analyzer (dev/tests).
        rtmlib_mode: rtmlib model preset — ``"balanced"`` (default),
            ``"lightweight"``, or ``"performance"``.
    """

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    enabled: bool = Field(default=False, description="Enable the analysis worker.")
    storage_dir: Path = Field(
        default=Path("data/clips"),
        description="Directory for staging consented clips during processing.",
    )
    report_dir: Path = Field(
        default=Path("data/reports"),
        description="Directory for persisted joint-angle reports (JSON).",
    )
    audit_log: Path = Field(
        default=Path("data/consents.jsonl"),
        description="Append-only consent audit log (JSONL, hashed tokens).",
    )
    video_retention_seconds: int = Field(
        default=0,
        ge=0,
        description="Seconds to retain a clip after processing; 0 = delete immediately.",
    )
    max_upload_bytes: int = Field(
        default=50 * 1024 * 1024,
        gt=0,
        description="Maximum accepted upload size in bytes (default 50 MiB).",
    )
    max_frames: int = Field(
        default=1800,
        gt=0,
        description="Maximum number of frames decoded per clip.",
    )
    allowed_extensions: tuple[str, ...] = Field(
        default=(".mp4", ".mov"),
        description="Accepted upload file extensions (lowercase, with dot).",
    )
    analyzer_backend: Literal["rtmlib", "mock"] = Field(
        default="rtmlib",
        description="Pose analyzer backend: real RTMPose or deterministic mock.",
    )
    rtmlib_mode: Literal["balanced", "lightweight", "performance"] = Field(
        default="balanced",
        description="rtmlib model size/speed preset.",
    )


def get_settings() -> Settings:
    """Load settings from the environment / `.env` file."""
    return Settings()
