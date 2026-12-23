from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from tally.clock import today
from tally.config import AppMode, Settings
from tally.db import DbSession
from tally.models import UserSession
from tally.routes.deps import AppSettings, CurrentSession, cookie_name
from tally.services import auth

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=1024)


class SessionInfo(BaseModel):
    email: str
    csrf_token: str
    mode: AppMode
    today: date
    plaid_configured: bool


def get_limiter(request: Request) -> auth.LoginLimiter:
    limiter: auth.LoginLimiter = request.app.state.login_limiter
    return limiter


def session_info(session: UserSession, settings: Settings) -> SessionInfo:
    return SessionInfo(
        email=session.user.email,
        csrf_token=session.csrf_token,
        mode=settings.app_mode,
        today=today(settings),
        plaid_configured=settings.plaid_configured,
    )


@router.post("/login")
def log_in(
    body: LoginRequest,
    response: Response,
    db: DbSession,
    settings: AppSettings,
    limiter: Annotated[auth.LoginLimiter, Depends(get_limiter)],
) -> SessionInfo:
    with limiter.one_attempt:
        if not limiter.allowed():
            raise HTTPException(429, "Too many failed logins. Wait five minutes and try again.")
        result = auth.log_in(db, body.email, body.password, settings.session_days)
        if result is None:
            limiter.record_failure()
            raise HTTPException(401, "That email and password don't match.")
        limiter.reset()
    token, session = result
    db.commit()
    response.set_cookie(
        cookie_name(settings),
        token,
        max_age=settings.session_days * 86400,
        httponly=True,
        secure=True,
        samesite="strict",
    )
    return session_info(session, settings)


@router.post("/logout", status_code=204)
def log_out(
    response: Response, db: DbSession, session: CurrentSession, settings: AppSettings
) -> None:
    db.delete(session)
    db.commit()
    response.delete_cookie(cookie_name(settings), httponly=True, secure=True, samesite="strict")


@router.get("/session")
def read_session(session: CurrentSession, settings: AppSettings) -> SessionInfo:
    return session_info(session, settings)
