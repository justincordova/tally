import secrets
import threading
import time
from collections import deque
from datetime import timedelta

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.errors import ConflictError
from tally.models import User, UserSession
from tally.security import hash_password, hash_token, new_token, verify_password

MAX_FAILURES = 5
FAILURE_WINDOW_SECONDS = 300


class LoginLimiter:
    """Block logins after repeated failures. In memory is enough for one process and one user."""

    def __init__(self) -> None:
        self._failures: deque[float] = deque()
        self._lock = threading.Lock()
        # Held for a whole attempt, so parallel guesses cannot all pass the check at once.
        self.one_attempt = threading.Lock()

    def allowed(self) -> bool:
        with self._lock:
            cutoff = time.monotonic() - FAILURE_WINDOW_SECONDS
            while self._failures and self._failures[0] < cutoff:
                self._failures.popleft()
            return len(self._failures) < MAX_FAILURES

    def record_failure(self) -> None:
        with self._lock:
            self._failures.append(time.monotonic())

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()


def needs_setup(db: Session) -> bool:
    return db.get(User, 1) is None


def create_first_user(db: Session, email: str, password: str) -> User:
    """Create the single user from the web. It never replaces one, because anyone can ask."""
    if not needs_setup(db):
        raise ConflictError("Tally already has an account. Reload the page to log in.")
    user = User(id=1, email=email, password_hash=hash_password(password))
    db.add(user)
    # Should another request get here first, the database's single row rule rejects this one.
    db.flush()
    return user


def save_user(db: Session, email: str, password: str) -> User:
    """Create the single user, or replace their login and end every session."""
    user = db.get(User, 1)
    if user is None:
        user = User(id=1, email=email.strip().lower(), password_hash=hash_password(password))
        db.add(user)
    else:
        user.email = email.strip().lower()
        user.password_hash = hash_password(password)
        db.execute(delete(UserSession))
    db.flush()
    return user


def log_in(db: Session, email: str, password: str, days: int) -> tuple[str, UserSession] | None:
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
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
    db.execute(delete(UserSession).where(UserSession.id != current.id))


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
