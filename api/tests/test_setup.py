import json
from datetime import timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from tally.clock import DEMO_TODAY
from tally.config import AppMode, Settings, get_settings
from tally.demo import export
from tally.demo.export import collect
from tally.errors import TallyError
from tally.models import Category, RecurringSeries, Transaction, User
from tally.models.enums import SeriesStatus
from tally.services.scheduler import recurring_job
from tally.services.setup import DEMO_EMAIL, DEMO_PASSWORD, prepare


@pytest.fixture
def db(db: Session) -> Session:
    """A database nobody has used, as on the first start. The demo user becomes user 1."""
    db.execute(text("TRUNCATE users RESTART IDENTITY CASCADE"))
    db.commit()
    db.expunge_all()
    return db


def count(db: Session, model: type) -> int:
    return db.scalar(select(func.count()).select_from(model)) or 0


def test_demo_setup_loads_once_and_keeps_later_edits(db: Session) -> None:
    prepare(db, get_settings())
    db.commit()
    transactions = count(db, Transaction)
    edited = db.scalars(select(Transaction)).first()
    assert edited is not None
    edited.notes = "kept"
    db.commit()
    prepare(db, get_settings())
    db.commit()
    assert count(db, Transaction) == transactions
    assert edited.notes == "kept"
    assert count(db, RecurringSeries) >= 8


def test_other_modes_start_empty(db: Session) -> None:
    settings = get_settings().model_copy(update={"app_mode": AppMode.SANDBOX})
    assert isinstance(settings, Settings)
    prepare(db, settings)
    db.commit()
    assert count(db, Category) == count(db, User) == count(db, Transaction) == 0


def test_demo_export_covers_every_month_and_transaction(anonymous: TestClient, db: Session) -> None:
    prepare(db, get_settings())
    db.commit()
    files = collect(anonymous)
    assert len(files["transactions"]) == count(db, Transaction)
    assert len({row["id"] for row in files["transactions"]}) == len(files["transactions"])
    assert files["dashboard-2026-12"]["is_current"] is True
    assert files["dashboard-2025-11"]["month"] == "2025-11"
    assert files["auth-session"]["csrf_token"] == ""


def test_excluding_a_bill_updates_its_recurring_series(anonymous: TestClient, db: Session) -> None:
    prepare(db, get_settings())
    db.commit()
    client = anonymous
    login = client.post("/api/auth/login", json={"email": DEMO_EMAIL, "password": DEMO_PASSWORD})
    client.headers["X-CSRF-Token"] = login.json()["csrf_token"]
    rent = [row for row in client.get("/api/recurring").json() if "Maple" in row["merchant"]]
    assert rent[0]["status"] == SeriesStatus.ACTIVE
    page = client.get("/api/transactions", params={"search": "Maple Street", "limit": 200}).json()
    for row in page["items"]:
        client.patch(f"/api/transactions/{row['id']}", json={"excluded": True}).raise_for_status()
    after = [row for row in client.get("/api/recurring").json() if "Maple" in row["merchant"]]
    assert after[0]["status"] == SeriesStatus.ENDED


def test_daily_refresh_finds_new_series(db: Session) -> None:
    prepare(db, get_settings())
    db.query(Transaction).update({"recurring_series_id": None})
    db.query(RecurringSeries).delete()
    db.commit()
    recurring_job(get_settings())()
    assert count(db, RecurringSeries) >= 8
    latest = db.scalar(select(func.max(RecurringSeries.next_date)))
    assert latest is not None
    assert latest > DEMO_TODAY + timedelta(days=1)


def test_export_writes_every_file(
    db: Session, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("sys.argv", ["export", str(tmp_path / "demo")])
    export.main()
    names = {path.stem for path in (tmp_path / "demo").iterdir()}
    assert {"accounts", "sync-runs", "transactions", "budgets-2026-12", "budgets-2027-01"} <= names
    runs = json.loads((tmp_path / "demo" / "sync-runs.json").read_text())
    assert all(run["can_undo"] is False for run in runs)
    sandbox = get_settings().model_copy(update={"app_mode": AppMode.SANDBOX})
    monkeypatch.setattr(export, "get_settings", lambda: sandbox)
    with pytest.raises(TallyError, match="APP_MODE=demo"):
        export.main()
