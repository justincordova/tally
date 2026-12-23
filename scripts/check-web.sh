#!/bin/sh
# Run every frontend check and stop at the first failure.
set -eu
cd "$(dirname "$0")/../web"
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
