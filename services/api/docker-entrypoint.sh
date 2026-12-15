#!/bin/sh
# Container startup: apply Alembic migrations, then serve.
#
# `set -e` makes a failed `alembic upgrade head` exit non-zero, so the
# instance restarts instead of serving traffic against a stale schema.
# `exec` keeps uvicorn as PID 1 so it receives SIGTERM on shutdown.
set -e

alembic upgrade head
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}"
