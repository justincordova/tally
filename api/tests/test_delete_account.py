from collections.abc import Callable

import pytest
from conftest import EMAIL, PASSWORD
from factories import make_account, make_transaction
from fake_plaid import TOKEN, FakePlaid, make_item, make_settings
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tally import cli
from tally.clock import DEMO_TODAY
from tally.config import get_settings
from tally.db import get_session_factory, system_session
from tally.demo.generate import generate_demo
from tally.models import PlaidItem, Transaction, User
from tally.plaid.client import PlaidError
from tally.routes.auth import get_client_factory
from tally.routes.deps import cookie_name
from tally.services.auth import create_user
from tally.services.users import owned_models

URL = "/api/auth/delete-account"


@pytest.fixture
def plaid(client: TestClient) -> FakePlaid:
    fake = FakePlaid()
    app = client.app
    assert isinstance(app, FastAPI)
    settings = make_settings()
    app.dependency_overrides[get_client_factory] = lambda: lambda: fake
    client.cookies.set(cookie_name(settings), client.cookies[cookie_name(get_settings())])
    app.dependency_overrides[get_settings] = lambda: settings
    return fake


def fill(db: Session) -> None:
    generate_demo(db, DEMO_TODAY)
    item = make_item(db)
    make_transaction(db, make_account(db, plaid_item_id=item.id), "-5")
    db.commit()


def rows_left(user_id: int) -> int:
    with system_session() as db:
        return sum(
            db.scalar(select(func.count()).select_from(model).where(model.user_id == user_id)) or 0
            for model in owned_models()
        )


def test_deleting_an_account_removes_everything_but_the_plan_count(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    fill(db)
    with get_session_factory()() as other:
        create_user(other, "other@example.com", PASSWORD)
        generate_demo(other, DEMO_TODAY)
        other.commit()
    kept = rows_left(2)
    assert client.post(URL, json={"current_password": PASSWORD}).status_code == 204
    assert plaid.removed == [TOKEN]
    assert (rows_left(1), rows_left(2)) == (0, kept)
    with system_session() as system:
        [item] = system.scalars(select(PlaidItem)).all()
        assert (item.user_id, item.encrypted_access_token) == (None, "")
        assert (item.institution_name, item.institution_id, item.cursor) == ("", None, None)
        assert system.scalars(select(User.email)).all() == ["other@example.com"]
    assert client.get("/api/auth/session").status_code == 401
    login = {"email": EMAIL, "password": PASSWORD}
    assert client.post("/api/auth/login", json=login).status_code == 401


def test_a_wrong_password_deletes_nothing(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    before = rows_left(1)
    assert client.post(URL, json={"current_password": "wrong"}).status_code == 400
    assert rows_left(1) == before
    assert client.get("/api/auth/session").status_code == 200


def test_a_bank_that_cannot_be_disconnected_keeps_the_account(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    fill(db)
    plaid.remove_error = PlaidError("INTERNAL_SERVER_ERROR")
    assert client.post(URL, json={"current_password": PASSWORD}).status_code >= 400
    assert db.scalar(select(func.count()).select_from(Transaction)) != 0
    assert client.get("/api/auth/session").status_code == 200


def test_the_demo_account_stays(client: TestClient) -> None:
    response = client.post(URL, json={"current_password": PASSWORD})
    assert (response.status_code, client.get("/api/auth/session").status_code) == (400, 200)


@pytest.fixture
def answers(monkeypatch: pytest.MonkeyPatch) -> Callable[[str], None]:
    settings = make_settings()
    monkeypatch.setattr(cli, "get_settings", lambda: settings)
    return lambda text: monkeypatch.setattr("builtins.input", lambda _: text)


def test_accounts_can_be_listed_and_deleted_on_the_command_line(
    db: Session, answers: Callable[[str], None], capsys: pytest.CaptureFixture[str]
) -> None:
    assert cli.main(["list-users"]) == 0
    assert EMAIL in capsys.readouterr().out
    answers("someone@else.com")
    assert cli.main(["delete-user", EMAIL]) == 1
    assert db.scalar(select(func.count()).select_from(User)) == 1
    assert cli.main(["delete-user", "nobody@example.com"]) == 1
    answers(EMAIL)
    assert cli.main(["delete-user", EMAIL]) == 0
    assert db.scalar(select(func.count()).select_from(User)) == 0
