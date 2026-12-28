"""Two people share this Tally. Neither may see, change, or use anything of the other's."""

import json
import re
from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
from conftest import PASSWORD
from factories import make_account, make_transaction
from fake_plaid import FakePlaid, make_item, make_settings
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.clock import DEMO_TODAY
from tally.config import get_settings
from tally.db import get_engine, get_session_factory, system_session
from tally.demo.generate import generate_demo
from tally.main import create_app
from tally.models import (
    Account,
    AssistantAccount,
    AssistantSettings,
    Base,
    Category,
    CategoryRule,
    PlaidItem,
    RecurringSeries,
    SyncRun,
    Transaction,
    TransactionSplit,
    User,
)
from tally.models.enums import (
    AssistantProvider,
    CategoryKind,
    RuleField,
    RuleMatch,
    RunKind,
    RunStatus,
)
from tally.ownership import act_as
from tally.plaid.client import get_client
from tally.recurring.service import refresh_recurring
from tally.routes.deps import cookie_name
from tally.services.auth import create_user, reset_password
from tally.services.locks import sync_lock
from tally.services.scheduler import recurring_job

OTHER = 2
OTHER_EMAIL = "other@example.com"
MAPPING = {
    "date_column": "Date",
    "description_column": "Name",
    "amount_column": "Amount",
    "date_format": "YYYY-MM-DD",
}
READS = sorted(
    path
    for path, methods in create_app().openapi()["paths"].items()
    if "get" in methods and "{" not in path and path != "/api/auth/options"
)
OWNED_TABLES = [
    table
    for table in Base.metadata.sorted_tables
    if "user_id" in table.columns and table.name != "sessions"
]


@pytest.fixture
def other(db: Session) -> Iterator[Session]:
    """A second account with something in every table."""
    with get_session_factory()() as session:
        create_user(session, OTHER_EMAIL, PASSWORD)
        generate_demo(session, DEMO_TODAY)
        refresh_recurring(session, DEMO_TODAY)
        item = make_item(session, provider_item_id="other-item")
        make_account(session, name="Other bank", plaid_item_id=item.id)
        run = SyncRun(kind=RunKind.CSV, status=RunStatus.SUCCEEDED, added=1)
        session.add(run)
        session.flush()
        account = make_account(session, name="Other CSV", current_balance=70)
        make_transaction(session, account, "-9", import_run_id=run.id)
        session.add(AssistantSettings(provider=AssistantProvider.OPENAI))
        session.add(AssistantAccount(provider=AssistantProvider.OPENAI, model="other-model"))
        session.commit()
        yield session


def rows_of(user_id: int) -> dict[str, list[Any]]:
    with get_engine().connect() as connection:
        return {
            table.name: [
                tuple(row)
                for row in connection.execute(
                    table.select()
                    .where(table.c.user_id == user_id)
                    .order_by(*table.primary_key.columns)
                )
            ]
            for table in OWNED_TABLES
        }


def first(db: Session, model: type[Any]) -> int:
    found = db.scalars(select(model.id).order_by(model.id)).first()
    assert found is not None
    return int(found)


def read_everything(client: TestClient) -> dict[str, Any]:
    pages = {}
    for path in READS:
        months = {"from": "2026-01", "to": "2026-12"} if path.startswith("/api/reports") else None
        response = client.get(path, params=months)
        assert response.status_code == 200, path
        is_json = response.headers["content-type"] == "application/json"
        pages[path] = response.json() if is_json else response.text
    # The number of banks is shared on purpose, because Plaid limits the whole installation.
    del pages["/api/plaid/items"]["recorded_count"]
    return pages


def test_the_other_account_has_something_in_every_table(other: Session) -> None:
    assert [name for name, rows in rows_of(OTHER).items() if not rows] == []


def test_no_page_changes_when_someone_else_adds_data(
    client: TestClient, db: Session, request: pytest.FixtureRequest
) -> None:
    make_transaction(db, make_account(db, name="Mine", current_balance=5), "-4")
    db.commit()
    before = read_everything(client)
    request.getfixturevalue("other")
    assert read_everything(client) == before
    assert "Other" not in json.dumps(before)


def test_every_id_of_someone_else_is_refused(
    client: TestClient, db: Session, other: Session
) -> None:
    fake = FakePlaid()
    app = client.app
    assert isinstance(app, FastAPI)
    settings = make_settings()
    app.dependency_overrides[get_client] = lambda: fake
    app.dependency_overrides[get_settings] = lambda: settings
    client.cookies.set(cookie_name(settings), client.cookies[cookie_name(get_settings())])

    mine = make_transaction(db, make_account(db), "-10")
    category = Category(name="Mine", group="Mine", icon="tag", kind=CategoryKind.EXPENSE)
    db.add(category)
    db.flush()
    rule = CategoryRule(
        position=1,
        field=RuleField.DESCRIPTION,
        match=RuleMatch.CONTAINS,
        value="x",
        category_id=category.id,
    )
    db.add(rule)
    db.commit()
    own, saved = rows_of(1), rows_of(OTHER)

    transaction = first(other, Transaction)
    account, item, run = first(other, Account), first(other, PlaidItem), first(other, SyncRun)
    theirs, series = first(other, Category), first(other, RecurringSeries)
    their_rule = first(other, CategoryRule)
    pattern = {"field": "description", "match": "contains", "value": "a"}
    split = [{"category_id": theirs, "amount": "-4"}, {"category_id": None, "amount": "-6"}]
    upload = {"files": {"file": ("a.csv", b"Date,Name,Amount\n2026-12-01,x,-1.00\n")}}
    form = {"account_id": str(account), "mapping": json.dumps(MAPPING)}

    bill = {"cadence": "monthly", "amount": "-5", "next_date": "2027-01-01"}
    new = {"amount": "-5", "description": "x", "date": "2026-12-01"}
    named = {"category_id": theirs}
    budgets = [{"category_id": category.id, "amount": "5"}, {"category_id": theirs, "amount": "5"}]

    requests: list[tuple[str, str, dict[str, Any]]] = [
        # Their rows, by path.
        ("get", f"/transactions/{transaction}", {}),
        ("patch", f"/transactions/{transaction}", {"json": {"notes": "x"}}),
        ("put", f"/transactions/{transaction}/splits", {"json": {"splits": []}}),
        ("patch", f"/accounts/{account}", {"json": {"name": "x"}}),
        ("patch", f"/categories/{theirs}", {"json": {"name": "x"}}),
        ("delete", f"/categories/{theirs}", {}),
        ("delete", f"/categories/{theirs}?replacement_id={category.id}", {}),
        ("put", f"/budgets/{theirs}", {"json": {"month": "2026-12", "amount": "5"}}),
        ("delete", f"/budgets/{theirs}?month=2026-12", {}),
        ("patch", f"/rules/{their_rule}", {"json": {**pattern, "category_id": category.id}}),
        ("delete", f"/rules/{their_rule}", {}),
        ("patch", f"/recurring/{series}", {"json": {"dismissed": True}}),
        ("put", f"/recurring/{series}", {"json": bill}),
        ("delete", f"/recurring/{series}", {}),
        ("delete", f"/transactions/{transaction}", {}),
        ("delete", f"/imports/{run}", {}),
        ("post", f"/plaid/items/{item}/repaired", {}),
        ("delete", f"/plaid/items/{item}?keep_history=false", {}),
        # Their rows, named by something of mine.
        ("patch", f"/transactions/{mine.id}", {"json": {"category_id": theirs}}),
        ("put", f"/transactions/{mine.id}/splits", {"json": {"splits": split}}),
        ("delete", f"/categories/{category.id}?replacement_id={theirs}", {}),
        ("post", "/rules", {"json": {**pattern, "category_id": theirs}}),
        ("patch", f"/rules/{rule.id}", {"json": {**pattern, "category_id": theirs}}),
        ("put", "/rules/order", {"json": {"ids": [rule.id, their_rule]}}),
        ("post", "/recurring", {"json": {**bill, "transaction_id": transaction}}),
        ("post", "/transactions", {"json": {**new, "account_id": account}}),
        ("post", "/transactions", {"json": {**new, "account_id": mine.account_id, **named}}),
        ("post", "/budgets", {"json": {"month": "2026-12", "budgets": budgets}}),
        ("post", "/plaid/link-token", {"json": {"item_id": item}}),
        ("post", "/imports/inspect", {**upload, "data": {"account_id": str(account)}}),
        ("post", "/imports/preview", {**upload, "data": form}),
        ("post", "/imports", {**upload, "data": form}),
    ]
    for method, path, body in requests:
        response = client.request(method, f"/api{path}", **body)
        assert response.status_code in (400, 404, 409), (method, path, response.text)

    review = client.post("/api/transactions/review", json={"ids": [transaction]})
    assert review.json()["reviewed"] == 0
    for name, value in (
        ("account_id", account),
        ("category_id", theirs),
        ("recurring_series_id", series),
    ):
        assert client.get("/api/transactions", params={name: value}).json()["items"] == []
    client.post("/api/sync").raise_for_status()

    assert rows_of(OTHER) == saved
    # Refused imports may leave a failed run behind, but nothing else of mine changed either.
    after = rows_of(1)
    assert {**after, "sync_runs": []} == {**own, "sync_runs": []}

    covered = {re.sub(r"\d+", "{}", path.split("?")[0]) for _, path, _ in requests}
    by_id = {
        re.sub(r"{\w+}", "{}", path.removeprefix("/api"))
        for path in create_app().openapi()["paths"]
        if "{" in path and "{provider}" not in path
    }
    assert by_id <= covered


def test_reviewing_by_date_leaves_other_accounts_alone(
    client: TestClient, db: Session, other: Session
) -> None:
    saved = rows_of(OTHER)
    client.post("/api/transactions/review", json={"before": "2027-01-01"}).raise_for_status()
    assert rows_of(OTHER) == saved


def test_both_accounts_can_use_the_same_category_name(client: TestClient, other: Session) -> None:
    name = other.scalars(select(Category.name)).first()
    body = {"name": name, "group": "Mine", "kind": "expense"}
    assert client.post("/api/categories", json=body).status_code == 201
    assert client.post("/api/categories", json=body).status_code == 409


def test_a_password_change_only_logs_out_that_account(
    anonymous: TestClient, db: Session, other: Session
) -> None:
    login = {"email": OTHER_EMAIL, "password": PASSWORD}
    anonymous.post("/api/auth/login", json=login).raise_for_status()
    user = db.scalars(select(User).where(User.id == 1)).one()
    reset_password(db, user, "a different password")
    db.commit()
    assert anonymous.get("/api/auth/session").json()["user_id"] == OTHER


def test_every_kind_of_query_is_limited(db: Session, other: Session) -> None:
    transaction, split = first(other, Transaction), first(other, TransactionSplit)
    assert db.get(Transaction, transaction) is None
    assert db.scalar(select(TransactionSplit).join(Transaction)) is None
    assert db.query(Transaction).filter(Transaction.id == transaction).count() == 0
    assert db.query(TransactionSplit).filter_by(id=split).delete() == 0
    assert db.query(Transaction).update({"notes": "x"}) == 0
    owned = other.get(Transaction, transaction)
    assert owned is not None
    act_as(other, 1)
    # Switching accounts forgets what was loaded, so nothing is served from memory.
    assert other.get(Transaction, transaction) is None


def test_a_session_without_a_user_cannot_touch_private_data(other: Session) -> None:
    with get_session_factory()() as nobody:
        with pytest.raises(RuntimeError, match="no user"):
            nobody.scalars(select(Transaction)).all()
        with pytest.raises(RuntimeError, match="no user"):
            nobody.query(Account).delete()


def test_a_row_cannot_be_given_to_someone_else(db: Session, other: Session) -> None:
    with pytest.raises(RuntimeError, match="another user"):
        make_account(db, user_id=OTHER)


def test_one_account_does_not_hold_up_the_other(db: Session, other: Session) -> None:
    with sync_lock(1), sync_lock(OTHER):
        pass


def test_daily_work_covers_every_account(db: Session, other: Session) -> None:
    account = make_account(db)
    for month in range(8, 13):
        make_transaction(db, account, "-12", date(2026, month, 3), merchant="My Club")
    db.commit()
    other.query(Transaction).update({"recurring_series_id": None})
    other.query(RecurringSeries).delete()
    other.commit()
    recurring_job(get_settings())()
    assert db.scalars(select(RecurringSeries.merchant)).all() == ["My Club"]
    assert len(other.scalars(select(RecurringSeries)).all()) >= 8


def test_everyone_sees_backups(client: TestClient, other: Session) -> None:
    with system_session() as system:
        system.add(SyncRun(kind=RunKind.BACKUP, status=RunStatus.SUCCEEDED))
        system.commit()
    runs = client.get("/api/sync/runs", params={"kind": "backup"}).json()
    assert [run["kind"] for run in runs] == ["backup"]


def test_a_table_cannot_be_read_around_the_limit(db: Session, other: Session) -> None:
    with pytest.raises(RuntimeError, match="Query the model"):
        db.execute(Transaction.__table__.select())
