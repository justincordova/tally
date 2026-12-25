# Tally

Self-hosted personal finance app. Each user's data is private to them. `docs/SPEC.md` is the source of truth for behavior.

## Commands

Run from `api/`:

- `docker compose -f ../compose.test.yml up -d --wait` starts the test database on port 55432
- `uv run pytest`, `uv run mypy`, `uv run ruff check .`, `uv run ruff format .`
- `DATABASE_URL=postgresql+psycopg://tally:tally@localhost:55432/tally_demo uv run alembic check`

Run from `web/`: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm build`.

Run from the root:

- `scripts/check-api.sh` and `scripts/check-web.sh` run every check above
- `scripts/generate-api-types.sh` after any API change; CI fails if the types are out of date
- `scripts/build-pages.sh` builds the browse-only demo site

All of these must pass before a commit. Use conventional commits with no AI attribution.

## Rules

- Money is `Decimal` in Python, `NUMERIC` in Postgres, and a string in JSON. Never a float.
- Negative amounts are money out. Plaid's opposite sign is converted once, in `tally/plaid/`.
- Totals come from `services/reporting.py`. Do not redefine what counts anywhere else.
- Syncs write original and derived columns. User columns change only as SPEC.md allows.
- Use `clock.today(settings)` for financial dates. Demo mode pins it.
- Private tables inherit `Owned`. Outside a request, open `db.user_session(user_id)`; use
  `system_session()` only for work that covers everyone. Statement inserts set `user_id` themselves.
- Hold `services/locks.sync_lock(user_id)` for syncs, imports, and recurring refreshes.
- Routes validate, call a service, commit, and respond. Services never commit unless their
  docstring says so.
- Raise `TallyError` (or a subclass) for problems the user can fix.
- Plaid Sandbox only. Never call Production, log tokens, or commit real financial data.
- Assistant tools only read. Changes are suggested, and the browser applies them after a click.
- Never delete `plaid_items` rows or the production volume.
- Ask before adding a dependency.
