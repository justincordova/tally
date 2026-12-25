import logging
import os
from collections.abc import Iterator
from io import StringIO
from pathlib import Path

os.environ["APP_MODE"] = "demo"
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL", "postgresql+psycopg://tally:tally@localhost:55432/tally_demo"
)
os.environ["SCHEDULER_ENABLED"] = "false"

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from tally.db import get_engine, user_session
from tally.log import SafeFormatter
from tally.main import create_app
from tally.models import Base, User
from tally.security import hash_password

EMAIL = "test@example.com"
PASSWORD = "correct horse battery"
PASSWORD_HASH = hash_password(PASSWORD)


@pytest.fixture(scope="session")
def database() -> None:
    with get_engine().begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    command.upgrade(Config(Path(__file__).parents[1] / "alembic.ini"), "head")


@pytest.fixture
def db(database: None) -> Iterator[Session]:
    """A session for user 1, who has no data yet. Commits are real, so locks and constraints are."""
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    with get_engine().begin() as connection:
        connection.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    with user_session(1) as session:
        session.add(User(email=EMAIL, password_hash=PASSWORD_HASH))
        session.commit()
        yield session


@pytest.fixture
def anonymous(db: Session) -> Iterator[TestClient]:
    with TestClient(create_app(), base_url="https://testserver") as client:
        yield client


@pytest.fixture
def client(anonymous: TestClient) -> TestClient:
    response = anonymous.post("/api/auth/login", json={"email": EMAIL, "password": PASSWORD})
    anonymous.headers["X-CSRF-Token"] = response.json()["csrf_token"]
    return anonymous


@pytest.fixture
def logs() -> Iterator[StringIO]:
    """Everything any library logs at any level, as Tally would write it. List it after `client`."""
    written = StringIO()
    handler = logging.StreamHandler(written)
    handler.setFormatter(SafeFormatter())
    root, own = logging.getLogger(), logging.getLogger("tally")
    levels = root.level, own.level
    root.addHandler(handler)
    root.setLevel(logging.DEBUG)
    own.setLevel(logging.DEBUG)
    yield written
    root.removeHandler(handler)
    root.setLevel(levels[0])
    own.setLevel(levels[1])
