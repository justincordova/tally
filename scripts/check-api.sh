#!/bin/sh
# Run every backend check and stop at the first failure.
set -eu
cd "$(dirname "$0")/../api"
export TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgresql+psycopg://tally:tally@localhost:55432/tally_demo}"
uv run ruff format --check .
uv run ruff check .
uv run mypy
uv run pytest
APP_MODE=demo DATABASE_URL="$TEST_DATABASE_URL" uv run alembic check
