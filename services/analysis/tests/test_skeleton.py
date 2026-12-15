"""Settings smoke tests for the analysis package."""

from analysis.config import get_settings


def test_settings_load_with_safe_defaults() -> None:
    settings = get_settings()
    assert settings.enabled is False
    assert settings.video_retention_seconds == 0
    assert settings.max_upload_bytes > 0
    assert ".mp4" in settings.allowed_extensions
    assert settings.analyzer_backend in {"rtmlib", "mock"}
