"""Failures that can happen anywhere: a lost database, a crash halfway, or odd settings."""

from collections.abc import Iterator
from io import StringIO
from threading import Event

import pytest
from factories import make_account, make_transaction
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, func, make_url, select, text
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session

from tally import main
from tally.config import Settings, get_settings
from tally.db import get_db, get_engine, is_unavailable
from tally.models import CategoryRule, SyncRun, Transaction
from tally.models.enums import RunKind, RunStatus
from tally.routes import rules
from tally.services import csv_import
from tally.services.default_categories import seed_categories


def crash(*_: object, **__: object) -> None:
    raise RuntimeError("private detail")


def test_a_database_that_is_down_gives_a_503(client: TestClient, logs: StringIO) -> None:
    address = make_url(get_settings().database_url.get_secret_value()).set(port=1)
    offline = create_engine(address)

    def broken_db() -> Iterator[Session]:
        with Session(offline) as session:
            yield session

    app = client.app
    assert isinstance(app, FastAPI)
    app.dependency_overrides[get_db] = broken_db
    for path in ("/api/health", "/api/accounts"):
        response = client.get(path)
        assert response.status_code == 503
        assert "can't reach its database" in response.json()["detail"]
        assert response.json()["request_id"] == response.headers["X-Request-ID"]
    assert "The database is unavailable: OperationalError" in logs.getvalue()
    assert "Traceback" not in logs.getvalue()


def test_a_dropped_connection_counts_as_unavailable(db: Session) -> None:
    pid = db.scalar(text("SELECT pg_backend_pid()"))
    with get_engine().begin() as other:
        other.execute(text("SELECT pg_terminate_backend(:pid)"), {"pid": pid})
    with pytest.raises(SQLAlchemyError) as lost:
        db.execute(text("SELECT 1"))
    assert is_unavailable(lost.value)
    db.rollback()


def test_a_slow_query_is_not_mistaken_for_a_lost_database(db: Session) -> None:
    db.execute(text("SET LOCAL statement_timeout = 20"))
    with pytest.raises(OperationalError) as slow:
        db.execute(text("SELECT pg_sleep(5)"))
    assert not is_unavailable(slow.value)


def test_a_crash_while_adding_a_rule_saves_nothing(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    gas = seed_categories(db)["Gas"]
    make_transaction(db, make_account(db), "-5", merchant="Fuel")
    db.commit()
    monkeypatch.setattr(rules, "refresh_recurring", crash)
    body = {"field": "merchant", "match": "equals", "value": "Fuel", "category_id": gas.id}
    assert client.post("/api/rules", json=body).status_code == 500
    assert db.scalar(select(func.count()).select_from(CategoryRule)) == 0
    assert db.scalars(select(Transaction.rule_category_id)).all() == [None]
    monkeypatch.undo()
    # The lock was released too.
    assert client.post("/api/rules", json=body).status_code == 201


def test_a_crash_while_undoing_an_import_deletes_nothing(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    run = SyncRun(kind=RunKind.CSV)
    db.add(run)
    db.flush()
    make_transaction(db, make_account(db), "-5", import_run_id=run.id)
    db.commit()
    monkeypatch.setattr(csv_import, "refresh_recurring", crash)
    assert client.delete(f"/api/imports/{run.id}").status_code == 500
    assert db.scalar(select(func.count()).select_from(Transaction)) == 1


@pytest.mark.parametrize("name", ["Nowhere/City", "../etc", "America"])
def test_unknown_timezone_is_explained(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    monkeypatch.setenv("TIMEZONE", name)
    with pytest.raises(ValidationError, match="TIMEZONE needs a name"):
        Settings()


def test_running_out_of_connections_counts_as_unavailable() -> None:
    address = get_settings().database_url.get_secret_value()
    small = create_engine(address, pool_size=1, max_overflow=0, pool_timeout=0.05)
    with small.connect(), pytest.raises(SQLAlchemyError) as full:
        small.connect()
    assert is_unavailable(full.value)
    small.dispose()


def test_startup_runs_the_jobs_and_closes_old_runs(
    db: Session, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    db.add(SyncRun(kind=RunKind.CSV))
    db.commit()
    settings = get_settings().model_copy(update={"scheduler_enabled": True})
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    finished = Event()
    monkeypatch.setattr(main, "run_backup_if_due", lambda _: finished.set())
    with TestClient(main.create_app()):
        assert finished.wait(10)
    db.expire_all()
    assert db.scalars(select(SyncRun.status)).all() == [RunStatus.FAILED]
    assert "Marked 1 unfinished runs as failed" in logs.getvalue()
    assert "Recurring refresh: 0 series found" in logs.getvalue()
