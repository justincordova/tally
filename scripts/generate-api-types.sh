#!/usr/bin/env bash
# Regenerates web/src/api/schema.d.ts from the FastAPI schema. CI fails if the result differs.
set -euo pipefail
cd "$(dirname "$0")/.."

schema="$(mktemp -d)/openapi.json"
(cd api && uv run python -c 'import json; from tally.main import create_app; print(json.dumps(create_app().openapi()))') > "$schema"
cd web
pnpm exec openapi-typescript "$schema" --default-non-nullable=false --output src/api/schema.d.ts
pnpm exec prettier --write src/api/schema.d.ts
