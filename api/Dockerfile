FROM python:3.14-slim AS build
COPY --from=ghcr.io/astral-sh/uv:0.9 /uv /usr/local/bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev --no-editable

FROM python:3.14-slim
# pg_dump must match the server's major version, so it comes from the PostgreSQL project.
RUN apt-get update \
  && apt-get install -y --no-install-recommends postgresql-common ca-certificates \
  && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
  && apt-get install -y --no-install-recommends postgresql-client-18 \
  && rm -rf /var/lib/apt/lists/*
RUN useradd --system --uid 1001 --create-home tally && install -d -o tally /app /backups
WORKDIR /app
COPY --from=build --chown=tally /app/.venv ./.venv
COPY --chown=tally alembic.ini ./
COPY --chown=tally migrations ./migrations
ENV PATH=/app/.venv/bin:$PATH PYTHONUNBUFFERED=1 BACKUP_DIR=/backups
USER tally
EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && tally prepare && exec uvicorn tally.main:app --host 0.0.0.0 --port 8000 --workers 1 --no-access-log"]
