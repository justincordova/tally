from typing import Annotated

from fastapi import Cookie, Depends, Header, HTTPException, Request

from tally.config import Settings, get_settings
from tally.db import DbSession
from tally.models import UserSession
from tally.services import auth

SESSION_COOKIE = "tally_session"
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

AppSettings = Annotated[Settings, Depends(get_settings)]


def require_session(
    request: Request,
    db: DbSession,
    tally_session: Annotated[str | None, Cookie()] = None,
    x_csrf_token: Annotated[str | None, Header()] = None,
) -> UserSession:
    """Require a login, plus a matching CSRF token on any request that changes data."""
    session = auth.find_session(db, tally_session) if tally_session else None
    if session is None:
        raise HTTPException(401, "Log in to continue.")
    if request.method not in SAFE_METHODS and not auth.csrf_matches(session, x_csrf_token):
        raise HTTPException(403, "Your session is out of date. Reload the page and try again.")
    return session


CurrentSession = Annotated[UserSession, Depends(require_session)]
