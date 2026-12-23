import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text

from tally.config import get_settings
from tally.db import DbSession, get_session_factory
from tally.errors import TallyError
from tally.routes import (
    accounts,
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
# httpx logs every request URL at INFO; keep provider traffic out of the logs.
logging.getLogger("httpx").setLevel(logging.WARNING)


def show_error(_: Request, error: Exception) -> JSONResponse:
    status = error.status_code if isinstance(error, TallyError) else 500
    return JSONResponse({"detail": str(error)}, status_code=status)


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
    app = FastAPI(
        title="Tally", lifespan=lifespan, docs_url="/api/docs", openapi_url="/api/openapi.json"
    )
    app.state.login_limiter = LoginLimiter()
    app.add_exception_handler(TallyError, show_error)
    app.include_router(auth.router, prefix="/api")
    for module in (
        accounts,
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
