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

from tally.db import get_engine, get_session_factory
from tally.log import SafeFormatter
from tally.main import create_app
from tally.models import Base
from tally.services.auth import save_user

EMAIL = "test@example.com"
PASSWORD = "correct horse battery"


@pytest.fixture(scope="session")
def database() -> None:
    with get_engine().begin() as connection:
        connection.execute(text("DROP SCHEMA public CASCADE; CREATE SCHEMA public"))
    command.upgrade(Config(Path(__file__).parents[1] / "alembic.ini"), "head")


@pytest.fixture
def db(database: None) -> Iterator[Session]:
    """A session on empty tables. Data is really committed, so locks and constraints are real."""
    tables = ", ".join(table.name for table in Base.metadata.sorted_tables)
    with get_engine().begin() as connection:
        connection.execute(text(f"TRUNCATE {tables} RESTART IDENTITY CASCADE"))
    with get_session_factory()() as session:
        yield session


@pytest.fixture
def anonymous(db: Session) -> Iterator[TestClient]:
    with TestClient(create_app(), base_url="https://testserver") as client:
        yield client


@pytest.fixture
def client(anonymous: TestClient, db: Session) -> TestClient:
    save_user(db, EMAIL, PASSWORD)
    db.commit()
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
