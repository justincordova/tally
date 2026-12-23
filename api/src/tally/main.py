import logging

from fastapi import Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text

from tally.db import DbSession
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

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
# httpx logs every request URL at INFO; keep provider traffic out of the logs.
logging.getLogger("httpx").setLevel(logging.WARNING)


def show_error(_: Request, error: Exception) -> JSONResponse:
    status = error.status_code if isinstance(error, TallyError) else 500
    return JSONResponse({"detail": str(error)}, status_code=status)


def create_app() -> FastAPI:
    app = FastAPI(title="Tally", docs_url="/api/docs", openapi_url="/api/openapi.json")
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
