from typing import Annotated

from fastapi import Depends, Header, HTTPException, Request

from tally.config import Settings, get_settings
from tally.db import DbSession
from tally.models import UserSession
from tally.ownership import act_as
from tally.services import auth

SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})

AppSettings = Annotated[Settings, Depends(get_settings)]


def cookie_name(settings: Settings) -> str:
    """Browsers share cookies between localhost ports, so each mode needs its own name."""
    return f"tally_{settings.app_mode}_session"


def require_session(
    request: Request,
    db: DbSession,
    settings: AppSettings,
    x_csrf_token: Annotated[str | None, Header()] = None,
) -> UserSession:
    """Require a login, plus a matching CSRF token on any request that changes data.

    From here on, the request can only reach the data of whoever is logged in.
    """
    token = request.cookies.get(cookie_name(settings))
    session = auth.find_session(db, token) if token else None
    if session is None:
        raise HTTPException(401, "Log in to continue.")
    if request.method not in SAFE_METHODS and not auth.csrf_matches(session, x_csrf_token):
        raise HTTPException(403, "Your session is out of date. Reload the page and try again.")
    act_as(db, session.user_id)
    return session


CurrentSession = Annotated[UserSession, Depends(require_session)]
