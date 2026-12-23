#!/usr/bin/env bash
# Builds the browse-only demo for GitHub Pages in web/dist-pages, using the real API on demo data.
# BASE_PATH is the folder it will be served from.
set -euo pipefail
cd "$(dirname "$0")/.."

export TEST_DB_PORT=55449
database=(docker compose -p tally-pages -f compose.test.yml)
trap '"${database[@]}" down' EXIT
"${database[@]}" up -d --wait

export APP_MODE=demo
export DATABASE_URL="postgresql+psycopg://tally:tally@localhost:$TEST_DB_PORT/tally_demo"
rm -rf web/public/demo
(cd api && uv run alembic upgrade head && uv run python -m tally.demo.export ../web/public/demo)

cd web
trap 'rm -rf public/demo; cd ..; "${database[@]}" down' EXIT
VITE_STATIC_DEMO=true pnpm exec vite build --base="${BASE_PATH:-/tally/}" --outDir dist-pages

if grep -rlE "plaid\.com|link-token|auth/login" dist-pages/assets; then
  echo "The demo build must not contain login or Plaid code." >&2
  exit 1
fi
