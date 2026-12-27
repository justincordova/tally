import logging
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from functools import partial
from importlib.metadata import version

from fastapi import Depends, FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.exc import DataError, IntegrityError, SQLAlchemyError

from tally.config import get_settings
from tally.db import DbSession, is_unavailable, system_session
from tally.errors import TallyError
from tally.log import RequestLog, describe, failure_response, setup_logging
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
    reports,
    rules,
    transactions,
)
from tally.routes.deps import require_session
from tally.services.auth import LoginLimiter
from tally.services.backup import run_backup_if_due
from tally.services.runs import fail_unfinished_runs
from tally.services.scheduler import Job, plaid_jobs, recurring_job, start_scheduler

logger = logging.getLogger(__name__)


def show_error(_: Request, error: Exception) -> JSONResponse:
    status = error.status_code if isinstance(error, TallyError) else 500
    if status < 500:
        return JSONResponse({"detail": str(error)}, status_code=status)
    logger.error("Request failed: %s", describe(error))
    return failure_response(str(error), status)


def show_validation_error(_: Request, error: Exception) -> JSONResponse:
    """FastAPI's usual response, without the prefix Pydantic puts before Tally's own messages."""
    problems = error.errors() if isinstance(error, RequestValidationError) else []
    detail = [{**row, "msg": row["msg"].removeprefix("Value error, ")} for row in problems]
    return JSONResponse({"detail": jsonable_encoder(detail)}, status_code=422)


def show_database_error(_: Request, error: Exception) -> JSONResponse:
    if isinstance(error, DataError):
        return JSONResponse({"detail": "One of those values can't be saved."}, status_code=400)
    if isinstance(error, SQLAlchemyError) and is_unavailable(error):
        logger.error("The database is unavailable: %s", describe(error))
        return failure_response("Tally can't reach its database. Try again in a moment.", 503)
    logger.error("Database error", exc_info=error)
    if isinstance(error, IntegrityError):
        detail = "Something else changed at the same time. Reload the page and try again."
        return JSONResponse({"detail": detail}, status_code=409)
    return failure_response("Tally had a database problem. Try again.", 500)


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    settings = get_settings()
    logger.info("Tally %s is starting in %s mode", version("tally"), settings.app_mode)
    with system_session() as db:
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
    logger.info("Tally stopped")


def create_app() -> FastAPI:
    setup_logging(get_settings().log_level)
    # The interactive docs are for development, so they are on only where the data is generated.
    schema = "/api/openapi.json" if get_settings().is_demo else None
    app = FastAPI(title="Tally", lifespan=lifespan, docs_url="/api/docs", openapi_url=schema)
    app.add_middleware(RequestLog)
    app.state.login_limiter = LoginLimiter()
    app.add_exception_handler(TallyError, show_error)
    app.add_exception_handler(RequestValidationError, show_validation_error)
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
        reports,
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
