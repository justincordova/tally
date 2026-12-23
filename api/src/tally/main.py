import logging
import traceback
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import DataError, SQLAlchemyError

from tally.config import get_settings
from tally.db import DbSession, get_session_factory
from tally.errors import TallyError
from tally.routes import (
    accounts,
    assistant,
    auth,
    budgets,
    categories,
    dashboard,
    imports,
    plaid,
    recurring,
    rules,
    transactions,
)
from tally.routes.deps import require_session
from tally.services.auth import LoginLimiter
from tally.services.backup import run_backup_if_due
from tally.services.runs import fail_unfinished_runs
from tally.services.scheduler import Job, plaid_jobs, recurring_job, start_scheduler

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# These log every request URL at INFO; keep provider traffic out of the logs.
for name in ("httpx", "httpx2"):
    logging.getLogger(name).setLevel(logging.WARNING)
logger = logging.getLogger(__name__)


def show_error(_: Request, error: Exception) -> JSONResponse:
    status = error.status_code if isinstance(error, TallyError) else 500
    return JSONResponse({"detail": str(error)}, status_code=status)


def show_database_error(_: Request, error: Exception) -> JSONResponse:
    """Postgres messages can quote saved values, so only the type and code location are logged."""
    if isinstance(error, DataError):
        return JSONResponse({"detail": "One of those values can't be saved."}, status_code=400)
    location = "".join(traceback.format_tb(error.__traceback__))
    logger.error("Database error: %s\n%s", type(error).__name__, location)
    return JSONResponse({"detail": "Tally had a database problem. Try again."}, status_code=500)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    with get_session_factory()() as db:
        fail_unfinished_runs(db)
        db.commit()
    scheduler = None
    if settings.scheduler_enabled:
        jobs: list[Job] = [
            *plaid_jobs(settings),
            recurring_job(settings),
            partial(run_backup_if_due, settings),
        ]
        scheduler = start_scheduler(jobs)
    yield
    if scheduler:
        scheduler.shutdown(wait=False)


def create_app() -> FastAPI:
    # The interactive docs are for development, so they are on only where the data is generated.
    schema = "/api/openapi.json" if get_settings().is_demo else None
    app = FastAPI(title="Tally", lifespan=lifespan, docs_url="/api/docs", openapi_url=schema)
    app.state.login_limiter = LoginLimiter()
    app.add_exception_handler(TallyError, show_error)
    app.add_exception_handler(SQLAlchemyError, show_database_error)
    app.include_router(auth.router, prefix="/api")
    for module in (
        accounts,
        assistant,
        budgets,
        categories,
        dashboard,
        imports,
        plaid,
        recurring,
        rules,
        transactions,
    ):
        app.include_router(module.router, prefix="/api", dependencies=[Depends(require_session)])

    @app.get("/api/health", tags=["health"])
    def health(db: DbSession) -> dict[str, str]:
        db.execute(text("SELECT 1"))
        return {"status": "ok"}

    return app


app = create_app()
