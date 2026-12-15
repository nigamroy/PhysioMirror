# syntax=docker/dockerfile:1
FROM python:3.12-slim

# rtmlib pulls opencv-python (non-headless) transitively; libGL/libglib are
# required at runtime for cv2 on Debian slim.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app
COPY pyproject.toml uv.lock README.md ./
COPY src ./src

# --all-extras installs the `pose` extra (rtmlib + onnxruntime).
RUN uv sync --frozen --all-extras --no-dev

# Privacy defaults: enabled explicitly, zero retention, reports/audit only.
ENV ENABLED=true \
    STORAGE_DIR=/data/clips \
    REPORT_DIR=/data/reports \
    AUDIT_LOG=/data/consents.jsonl \
    VIDEO_RETENTION_SECONDS=0 \
    ANALYZER_BACKEND=rtmlib \
    RTMLIB_MODE=balanced
VOLUME /data

EXPOSE 8000
# Note: first analysis request downloads RTMPose/YOLOX ONNX weights into
# ~/.cache/rtmlib (inside the container). Bake them into the image or mount
# a cache volume for offline deployments — see README.
CMD ["uv", "run", "--no-sync", "uvicorn", "analysis.api:app", "--host", "0.0.0.0", "--port", "8000"]
