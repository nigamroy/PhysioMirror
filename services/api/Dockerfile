FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/

WORKDIR /app

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    # Resolve alembic/uvicorn straight from the venv — the app runs as a
    # non-root user, so `uv run` (which wants a writable cache) is avoided.
    PATH="/app/.venv/bin:$PATH" \
    # Container listen port; the routing Worker targets it via
    # `ApiContainer.defaultPort` (worker/index.ts).
    PORT=8000

RUN useradd --uid 10001 --create-home appuser

# Install dependencies first for better layer caching.
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev

# Application source, Alembic migrations (run at container start by
# docker-entrypoint.sh), ops scripts, committed OpenAPI.
COPY app ./app
COPY alembic ./alembic
COPY alembic.ini ./
COPY scripts ./scripts
COPY openapi.json ./
COPY docker-entrypoint.sh ./

RUN chmod +x docker-entrypoint.sh && chown -R appuser:appuser /app

USER appuser

EXPOSE 8000

ENTRYPOINT ["./docker-entrypoint.sh"]
