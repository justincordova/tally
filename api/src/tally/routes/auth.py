import logging
from collections.abc import Callable
from datetime import date
from typing import Annotated, Self

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field, StringConstraints, model_validator

from tally.clock import today
from tally.config import AppMode, Settings
from tally.db import DbSession
from tally.models import UserSession
from tally.plaid.client import PlaidClient, get_client
from tally.routes.deps import AppSettings, CurrentSession, cookie_name
from tally.schemas import PatchModel
from tally.security import (
    MAX_PASSWORD_LENGTH,
    MIN_PASSWORD_LENGTH,
    hash_password,
)
from tally.services import auth, users

router = APIRouter(prefix="/auth", tags=["auth"])
logger = logging.getLogger(__name__)


class LoginRequest(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=1024)


Email = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_lower=True, max_length=254, pattern=r"^[^@\s\x00]+@[^@\s\x00]+$"
    ),
]
DisplayName = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=60, pattern=r"^[^\x00]*$")
]


class AuthOptions(BaseModel):
    has_accounts: bool
    can_sign_up: bool


class SignupRequest(BaseModel):
    email: Email
    password: str = Field(min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH)


class ProfileEdit(PatchModel):
    name: DisplayName | None = None
    email: Email | None = None
    new_password: str | None = Field(
        default=None, min_length=MIN_PASSWORD_LENGTH, max_length=MAX_PASSWORD_LENGTH
    )
    current_password: str | None = Field(default=None, max_length=1024)

    @property
    def changes_login(self) -> bool:
        return self.email is not None or self.new_password is not None

    @model_validator(mode="after")
    def require_password(self) -> Self:
        if self.changes_login and not self.current_password:
            raise ValueError("Enter your current password to change your email or password.")
        return self


class DeleteAccount(BaseModel):
    current_password: str = Field(max_length=1024)


class SessionInfo(BaseModel):
    user_id: int
    email: str
    name: str
    csrf_token: str
    mode: AppMode
    today: date
    plaid_configured: bool


def get_limiter(request: Request) -> auth.LoginLimiter:
    limiter: auth.LoginLimiter = request.app.state.login_limiter
    return limiter


def get_client_factory() -> Callable[[], PlaidClient]:
    """Demo mode has no client, and only accounts with a linked bank need one."""
    return get_client


def session_info(session: UserSession, settings: Settings) -> SessionInfo:
    return SessionInfo(
        user_id=session.user_id,
        email=session.user.email,
        name=session.user.name,
        csrf_token=session.csrf_token,
        mode=settings.app_mode,
        today=today(settings),
        plaid_configured=settings.plaid_configured,
    )


def set_session_cookie(response: Response, token: str, settings: Settings) -> None:
    response.set_cookie(
        cookie_name(settings),
        token,
        max_age=settings.session_days * 86400,
        httponly=True,
        secure=True,
        samesite="strict",
    )


@router.get("/options")
def read_options(db: DbSession, settings: AppSettings) -> AuthOptions:
    has_accounts = auth.has_users(db)
    return AuthOptions(
        has_accounts=has_accounts, can_sign_up=settings.allow_signups or not has_accounts
    )


@router.post("/signup")
def sign_up(
    body: SignupRequest, response: Response, db: DbSession, settings: AppSettings
) -> SessionInfo:
    """Create an account and log in to it. The first account can always be created."""
    if not settings.allow_signups and not auth.is_first_user(db):
        raise HTTPException(403, "New accounts are turned off on this Tally.")
    user = auth.create_user(db, body.email, body.password)
    token, session = auth.start_session(db, user, settings.session_days)
    db.commit()
    logger.info("Account %d created", user.id)
    set_session_cookie(response, token, settings)
    return session_info(session, settings)


@router.post("/login")
def log_in(
    body: LoginRequest,
    response: Response,
    db: DbSession,
    settings: AppSettings,
    limiter: Annotated[auth.LoginLimiter, Depends(get_limiter)],
) -> SessionInfo:
    with limiter.one_attempt():
        if not limiter.allowed(body.email):
            logger.warning("Login refused after too many failures")
            raise HTTPException(429, "Too many failed logins. Wait five minutes and try again.")
        result = auth.log_in(db, body.email, body.password, settings.session_days)
        if result is None:
            limiter.record_failure(body.email)
            logger.warning("Login failed")
            raise HTTPException(401, "That email and password don't match.")
        limiter.reset(body.email)
    token, session = result
    db.commit()
    logger.info("Logged in")
    set_session_cookie(response, token, settings)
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


@router.patch("/profile")
def edit_profile(
    body: ProfileEdit,
    db: DbSession,
    session: CurrentSession,
    settings: AppSettings,
    limiter: Annotated[auth.LoginLimiter, Depends(get_limiter)],
) -> SessionInfo:
    """Change the display name, or the login after checking the current password."""
    user = session.user
    if body.changes_login:
        limiter.check_password(user, body.current_password or "")
    if body.name is not None:
        user.name = body.name
    if body.email is not None:
        auth.check_email_is_free(db, body.email, user.id)
        user.email = body.email
    if body.new_password is not None:
        user.password_hash = hash_password(body.new_password)
        auth.end_other_sessions(db, session)
    db.commit()
    if body.email is not None:
        logger.info("Email changed")
    if body.new_password is not None:
        logger.info("Password changed and other devices logged out")
    return session_info(session, settings)


@router.post("/logout-others", status_code=204)
def log_out_others(db: DbSession, session: CurrentSession) -> None:
    auth.end_other_sessions(db, session)
    db.commit()


@router.post("/delete-account", status_code=204)
def delete_account(
    body: DeleteAccount,
    response: Response,
    db: DbSession,
    session: CurrentSession,
    settings: AppSettings,
    limiter: Annotated[auth.LoginLimiter, Depends(get_limiter)],
    connect: Annotated[Callable[[], PlaidClient], Depends(get_client_factory)],
) -> None:
    """Disconnect every bank, then delete the account and everything in it."""
    limiter.check_password(session.user, body.current_password)
    users.delete_user(db, session.user_id, settings, connect)
    response.delete_cookie(cookie_name(settings), httponly=True, secure=True, samesite="strict")
