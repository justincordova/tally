"""Logging for the whole app: one format, a request id on every line, and no private data.

Log ids, counts, durations, and error types. Never log tokens, emails, merchants, amounts, notes, or
chat text. Messages of unexpected errors can quote any of those, so tracebacks leave them out.
"""

import logging
import re
import time
import traceback
import uuid
from contextvars import ContextVar
from types import TracebackType

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from tally.errors import TallyError

FORMAT = "%(asctime)s %(levelname)s %(name)s [%(request_id)s] %(message)s"
HANDLER_NAME = "tally"
REQUEST_ID_HEADER = "X-Request-ID"
REQUEST_ID_SHAPE = re.compile(r"[A-Za-z0-9-]{8,64}")
API_PREFIX = "/api"
HEALTH_ROUTE = "/api/health"

request_id: ContextVar[str] = ContextVar("request_id", default="-")

logger = logging.getLogger(__name__)

ErrorInfo = (
    tuple[type[BaseException], BaseException, TracebackType | None] | tuple[None, None, None]
)


def describe(error: BaseException) -> str:
    """An error's type, plus the parts that are known to be safe."""
    name = type(error).__name__
    if isinstance(error, TallyError):
        return f"{name}: {error}"
    # Postgres error codes say what went wrong without quoting any values.
    code = getattr(error, "sqlstate", None)
    return f"{name} ({code})" if code else name


class SafeFormatter(logging.Formatter):
    def __init__(self) -> None:
        super().__init__(FORMAT)

    def format(self, record: logging.LogRecord) -> str:
        record.request_id = request_id.get()
        # Another handler may have cached a traceback that includes the error's message.
        record.exc_text = None
        text = super().format(record)
        record.exc_text = None
        return text

    def formatException(self, ei: ErrorInfo) -> str:
        """Show where each error in the chain happened, without its message."""
        parts: list[str] = []
        error = ei[1]
        seen: set[int] = set()
        while error is not None and id(error) not in seen:
            seen.add(id(error))
            frames = "".join(traceback.format_tb(error.__traceback__))
            parts.append(f"Traceback (most recent call last):\n{frames}{describe(error)}")
            hidden = None if error.__suppress_context__ else error.__context__
            error = error.__cause__ or hidden
        return "\n\nCaused by:\n".join(parts)


def setup_logging(level: str) -> None:
    """Send every log line to stderr in one format. Safe to call more than once."""
    root = logging.getLogger()
    for old in [handler for handler in root.handlers if handler.name == HANDLER_NAME]:
        root.removeHandler(old)
    handler = logging.StreamHandler()
    handler.name = HANDLER_NAME
    handler.setFormatter(SafeFormatter())
    root.addHandler(handler)
    # Libraries log request URLs, request bodies, and every scheduled check below this level.
    root.setLevel(logging.WARNING)
    logging.getLogger("tally").setLevel(level)
    for name in ("alembic", "uvicorn"):
        library = logging.getLogger(name)
        library.handlers.clear()
        library.propagate = True
        library.setLevel(max(logging.INFO, logging.getLevelNamesMapping()[level]))
    logging.getLogger("alembic.runtime.plugins").setLevel(logging.WARNING)
    # Its lines hold raw URLs. RequestLog writes a safe one instead.
    logging.getLogger("uvicorn.access").disabled = True


def failure_response(detail: str, status: int) -> JSONResponse:
    """A failure on Tally's side. The id leads to the matching lines in the log."""
    return JSONResponse({"detail": detail, "request_id": request_id.get()}, status_code=status)


def choose_id(sent: str | None) -> str:
    return sent if sent and REQUEST_ID_SHAPE.fullmatch(sent) else uuid.uuid4().hex


def route_template(scope: Scope) -> str:
    """The route's pattern, such as /api/transactions/{transaction_id}. Real URLs hold searches."""
    template = getattr(scope.get("route"), "path", None)
    if template is None:
        return "(no route)"
    # A route added through a router does not know the prefix it was added under.
    prefixed = scope["path"].startswith(API_PREFIX) and not template.startswith(API_PREFIX)
    return f"{API_PREFIX}{template}" if prefixed else str(template)


def log_request(scope: Scope, status: int, started: float) -> None:
    route = route_template(scope)
    if status >= 500:
        level = logging.ERROR
    elif route == HEALTH_ROUTE:
        level = logging.DEBUG
    else:
        level = logging.INFO
    duration = (time.perf_counter() - started) * 1000
    logger.log(level, "%s %s %d in %.0f ms", scope["method"], route, status, duration)


class RequestLog:
    """Give each request an id, log it once when it ends, and answer for unexpected errors."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        started = time.perf_counter()
        status: int | None = None

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)[REQUEST_ID_HEADER] = request_id.get()
            await send(message)

        token = request_id.set(choose_id(Headers(scope=scope).get(REQUEST_ID_HEADER)))
        try:
            try:
                await self.app(scope, receive, send_with_id)
            except Exception:
                # Raising it again would make the server log it a second time, with its message.
                logger.exception("Unexpected error")
                if status is None:
                    response = failure_response("Something went wrong in Tally. Try again.", 500)
                    await response(scope, receive, send_with_id)
                status = 500
            log_request(scope, status or 500, started)
        finally:
            request_id.reset(token)
