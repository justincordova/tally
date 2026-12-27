import logging
import secrets
import threading
import time
from collections import deque
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import timedelta

from sqlalchemy import delete, select, text
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.errors import ConflictError, TallyError
from tally.models import User, UserSession
from tally.ownership import act_as
from tally.security import hash_password, hash_token, new_token, verify_password
from tally.services.default_categories import seed_categories

MAX_FAILURES = 5
FAILURE_WINDOW_SECONDS = 300
ATTEMPT_WAIT_SECONDS = 3
_SIGNUP_LOCK_ID = 7_425_502

logger = logging.getLogger(__name__)


class TooManyAttemptsError(TallyError):
    status_code = 429


class LoginLimiter:
    """Block an email after repeated failures. In memory is enough for one process.

    Each email has its own count, so wrong guesses at one account don't lock out the others.
    """

    def __init__(self) -> None:
        self._failures: dict[str, deque[float]] = {}
        self._lock = threading.Lock()
        # Held for a whole attempt, so parallel guesses cannot all pass the check at once.
        self._attempt = threading.Lock()

    @contextmanager
    def one_attempt(self) -> Iterator[None]:
        # Without a limit, a flood of logins would leave no threads for anything else.
        if not self._attempt.acquire(timeout=ATTEMPT_WAIT_SECONDS):
            raise TooManyAttemptsError("Too many logins at once. Try again in a moment.")
        try:
            yield
        finally:
            self._attempt.release()

    def check_password(self, user: User, password: str) -> None:
        """Ask for the password again before a change that can't be taken back."""
        with self.one_attempt():
            if not self.allowed(user.email):
                logger.warning("Password check refused after too many wrong ones")
                raise TooManyAttemptsError("Too many wrong passwords. Wait five minutes.")
            if not verify_password(password, user.password_hash):
                self.record_failure(user.email)
                logger.warning("Password check failed")
                raise TallyError("Your current password isn't right.")
            self.reset(user.email)

    def allowed(self, email: str) -> bool:
        with self._lock:
            cutoff = time.monotonic() - FAILURE_WINDOW_SECONDS
            # Forget old failures for every email, so this can't grow without end.
            for key, failures in list(self._failures.items()):
                while failures and failures[0] < cutoff:
                    failures.popleft()
                if not failures:
                    del self._failures[key]
            return len(self._failures.get(clean_email(email), ())) < MAX_FAILURES

    def record_failure(self, email: str) -> None:
        with self._lock:
            self._failures.setdefault(clean_email(email), deque()).append(time.monotonic())

    def reset(self, email: str) -> None:
        with self._lock:
            self._failures.pop(clean_email(email), None)


def clean_email(email: str) -> str:
    return email.strip().lower()


def find_user(db: Session, email: str) -> User | None:
    return db.scalar(select(User).where(User.email == clean_email(email)))


def has_users(db: Session) -> bool:
    return db.scalar(select(User.id).limit(1)) is not None


def is_first_user(db: Session) -> bool:
    """Whether nobody has an account yet. Two first sign-ups at once wait for each other."""
    db.execute(text("SELECT pg_advisory_xact_lock(:id)"), {"id": _SIGNUP_LOCK_ID})
    return not has_users(db)


def check_email_is_free(db: Session, email: str, user_id: int | None = None) -> None:
    user = find_user(db, email)
    if user is not None and user.id != user_id:
        raise ConflictError("That email already has an account.")


def create_user(db: Session, email: str, password: str) -> User:
    """Add an account with the default categories. The session acts as the new user from here."""
    check_email_is_free(db, email)
    user = User(email=clean_email(email), password_hash=hash_password(password))
    db.add(user)
    db.flush()
    act_as(db, user.id)
    seed_categories(db)
    return user


def reset_password(db: Session, user: User, password: str) -> None:
    """Set a new password and log the user out everywhere."""
    user.password_hash = hash_password(password)
    db.execute(delete(UserSession).where(UserSession.user_id == user.id))
    db.flush()


def log_in(db: Session, email: str, password: str, days: int) -> tuple[str, UserSession] | None:
    user = find_user(db, email)
    if not verify_password(password, user.password_hash if user else None) or user is None:
        return None
    return start_session(db, user, days)


def start_session(db: Session, user: User, days: int) -> tuple[str, UserSession]:
    db.execute(delete(UserSession).where(UserSession.expires_at <= utc_now()))
    token = new_token()
    session = UserSession(
        user=user,
        token_hash=hash_token(token),
        csrf_token=new_token(),
        expires_at=utc_now() + timedelta(days=days),
    )
    db.add(session)
    db.flush()
    return token, session


def end_other_sessions(db: Session, current: UserSession) -> None:
    db.execute(
        delete(UserSession).where(
            UserSession.user_id == current.user_id, UserSession.id != current.id
        )
    )


def find_session(db: Session, token: str) -> UserSession | None:
    return db.scalar(
        select(UserSession).where(
            UserSession.token_hash == hash_token(token), UserSession.expires_at > utc_now()
        )
    )


def csrf_matches(session: UserSession, header: str | None) -> bool:
    return header is not None and secrets.compare_digest(
        session.csrf_token.encode(), header.encode()
    )
