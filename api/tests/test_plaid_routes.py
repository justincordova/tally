import logging
from datetime import UTC, datetime
from io import StringIO
from typing import Any

import pytest
from cryptography.fernet import Fernet
from factories import make_account
from fake_plaid import TOKEN, TOKEN_KEY, FakePlaid, bank_transaction, make_item, make_settings
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.config import AppMode, Settings, get_settings
from tally.models import PlaidItem
from tally.models.enums import ItemStatus
from tally.plaid.client import LOGIN_REQUIRED, PlaidError, get_client
from tally.routes.deps import cookie_name
from tally.security import decrypt
from tally.services import locks
from tally.services.locks import sync_lock

LINK = {
    "public_token": "public-1",
    "institution_id": "ins_1",
    "institution_name": "First Bank",
    "accounts": [{"name": "Checking", "mask": "1111"}],
}


def use_settings(client: TestClient, settings: Settings) -> None:
    app = client.app
    assert isinstance(app, FastAPI)
    app.dependency_overrides[get_settings] = lambda: settings
    # Each mode has its own cookie, so carry the login over.
    client.cookies.set(cookie_name(settings), client.cookies[cookie_name(get_settings())])


@pytest.fixture
def plaid(client: TestClient) -> FakePlaid:
    """Run the app in sandbox mode with a fake bank."""
    fake = FakePlaid()
    app = client.app
    assert isinstance(app, FastAPI)
    app.dependency_overrides[get_client] = lambda: fake
    use_settings(client, make_settings())
    return fake


def linked_bank(db: Session, **account: Any) -> PlaidItem:
    item = make_item(db, institution_id="ins_1")
    make_account(db, plaid_item_id=item.id, provider_account_id="checking", **account)
    db.commit()
    return item


def test_linking_saves_an_encrypted_token_and_never_returns_it(
    client: TestClient, db: Session, plaid: FakePlaid, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    response = client.post("/api/plaid/items", json=LINK)
    assert response.status_code == 201
    assert response.json()["status"] == "active"
    item = db.scalars(select(PlaidItem)).one()
    assert decrypt(item.encrypted_access_token, TOKEN_KEY) == TOKEN
    everything = response.text + client.get("/api/plaid/items").text + caplog.text
    assert TOKEN not in everything
    assert item.encrypted_access_token not in everything


def test_likely_duplicate_is_not_exchanged_until_confirmed(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    linked_bank(db, mask="1111")
    response = client.post("/api/plaid/items", json=LINK)
    assert (response.status_code, response.json()["code"]) == (409, "likely_duplicate")
    assert plaid.exchanged == []
    confirmed = client.post("/api/plaid/items", json={**LINK, "confirm_duplicate": True})
    assert confirmed.status_code == 201
    assert plaid.exchanged == ["public-1"]


@pytest.mark.parametrize(
    ("known", "link", "status"),
    [
        ({"mask": "9999"}, {}, 201),
        ({"mask": None}, {}, 409),
        ({"mask": "1111"}, {"institution_id": "ins_2", "institution_name": "Other"}, 201),
        ({"mask": "1111"}, {"institution_id": None}, 409),
    ],
)
def test_duplicates_match_on_bank_and_mask_then_name(
    client: TestClient,
    db: Session,
    plaid: FakePlaid,
    known: dict[str, Any],
    link: dict[str, Any],
    status: int,
) -> None:
    linked_bank(db, **known)
    assert client.post("/api/plaid/items", json={**LINK, **link}).status_code == status


def test_bank_that_has_not_synced_yet_counts_as_a_duplicate(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    make_item(db)
    assert client.post("/api/plaid/items", json=LINK).status_code == 409


@pytest.mark.parametrize(("keep_history", "status"), [(True, 409), (False, 201)])
def test_relinking_a_removed_bank_warns_only_if_history_was_kept(
    client: TestClient, db: Session, plaid: FakePlaid, keep_history: bool, status: int
) -> None:
    item = linked_bank(db, mask="1111")
    client.delete(f"/api/plaid/items/{item.id}", params={"keep_history": keep_history})
    assert client.post("/api/plaid/items", json=LINK).status_code == status


def test_production_linking_needs_the_explicit_setting(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    use_settings(client, make_settings(AppMode.PRODUCTION))
    assert client.post("/api/plaid/link-token", json={}).status_code == 403
    assert client.post("/api/plaid/items", json=LINK).status_code == 403
    assert (plaid.exchanged, plaid.link_tokens_for) == ([], [])
    use_settings(client, make_settings(AppMode.PRODUCTION, allow_production_linking=True))
    assert client.post("/api/plaid/items", json=LINK).status_code == 201


def test_bad_encryption_key_is_caught_before_exchange(client: TestClient, plaid: FakePlaid) -> None:
    use_settings(client, make_settings(token_encryption_key=SecretStr("not-a-key")))
    assert client.post("/api/plaid/items", json=LINK).status_code == 409
    assert plaid.exchanged == []


def test_repair_uses_update_mode_and_resumes_syncing(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    item = make_item(db, status=ItemStatus.LOGIN_REQUIRED)
    response = client.post("/api/plaid/link-token", json={"item_id": item.id})
    assert response.json() == {"link_token": "link-token"}
    assert plaid.link_tokens_for == [TOKEN]
    repaired = client.post(f"/api/plaid/items/{item.id}/repaired")
    assert repaired.json()["status"] == "active"
    assert client.post("/api/plaid/items/999/repaired").status_code == 404


@pytest.mark.parametrize("keep_history", [True, False])
def test_removing_a_bank_closes_accounts_and_keeps_its_row(
    client: TestClient, db: Session, plaid: FakePlaid, keep_history: bool
) -> None:
    item = linked_bank(db)
    url = f"/api/plaid/items/{item.id}"
    assert client.delete(url, params={"keep_history": keep_history}).status_code == 204
    db.expire_all()
    assert plaid.removed == [TOKEN]
    assert item.status == ItemStatus.REMOVED
    assert item.accounts[0].closed_at is not None
    assert item.accounts[0].hidden is not keep_history
    listed = client.get("/api/plaid/items").json()
    assert listed == {"items": [], "recorded_count": 1, "limit": 10}
    assert client.delete(url, params={"keep_history": True}).status_code == 404


def test_failed_removal_changes_nothing_unless_plaid_already_removed_it(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    item = linked_bank(db)
    url = f"/api/plaid/items/{item.id}?keep_history=true"
    plaid.remove_error = PlaidError("INTERNAL_SERVER_ERROR")
    assert client.delete(url).status_code == 502
    db.expire_all()
    assert item.removed_at is None
    plaid.remove_error = PlaidError("ITEM_NOT_FOUND")
    assert client.delete(url).status_code == 204


def test_removal_does_not_wait_forever_for_a_sync(
    client: TestClient, db: Session, plaid: FakePlaid, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(locks, "EDIT_WAIT_MS", 50)
    item = linked_bank(db)
    with sync_lock(1):
        response = client.delete(f"/api/plaid/items/{item.id}?keep_history=true")
    assert response.status_code == 409
    assert plaid.removed == []


def test_sync_now_covers_every_bank_and_records_runs(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    make_item(db, status=ItemStatus.LOGIN_REQUIRED)
    make_item(db, "other", last_synced_at=datetime.now(UTC))
    plaid.add_page(None, "c1", added=[bank_transaction("t1")])
    plaid.accounts["other"] = []
    plaid.errors["other", None] = [PlaidError(LOGIN_REQUIRED)]
    first, second = client.post("/api/sync").json()
    assert (first["status"], first["added"]) == ("succeeded", 1)
    assert (second["status"], second["error"]) == ("failed", "This bank needs you to log in again.")
    assert client.get("/api/sync/runs").json() == [second, first]
    assert client.get("/api/sync/runs?kind=backup").json() == []


def test_sync_now_conflicts_with_a_running_sync(client: TestClient, plaid: FakePlaid) -> None:
    with sync_lock(1):
        assert client.post("/api/sync").status_code == 409


def test_demo_mode_refuses_to_sync_or_link(client: TestClient) -> None:
    assert client.post("/api/sync").status_code == 409
    assert client.post("/api/plaid/items", json=LINK).status_code == 409
    assert client.get("/api/plaid/items").json()["items"] == []


def test_plaid_routes_require_login(anonymous: TestClient) -> None:
    assert anonymous.get("/api/plaid/items").status_code == 401
    assert anonymous.post("/api/sync").status_code == 401


def test_a_healthy_bank_can_share_other_accounts(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    item = make_item(db)
    body = {"item_id": item.id, "select_accounts": True}
    assert client.post("/api/plaid/link-token", json=body).status_code == 200
    assert (plaid.link_tokens_for, plaid.account_selection) == ([TOKEN], [True])
    assert client.post("/api/plaid/link-token", json={"select_accounts": True}).status_code == 422


def test_a_new_link_starts_without_a_bank(client: TestClient, plaid: FakePlaid) -> None:
    assert client.post("/api/plaid/link-token", json={}).json() == {"link_token": "link-token"}
    assert plaid.link_tokens_for == [None]


def test_a_changed_encryption_key_is_explained(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    item = make_item(db)
    other = SecretStr(Fernet.generate_key().decode())
    use_settings(client, make_settings(token_encryption_key=other))
    response = client.post("/api/plaid/link-token", json={"item_id": item.id})
    assert response.status_code == 409
    assert "TOKEN_ENCRYPTION_KEY" in response.json()["detail"]
    use_settings(client, make_settings(token_encryption_key=None))
    confirmed = LINK | {"confirm_duplicate": True}
    assert "not set" in client.post("/api/plaid/items", json=confirmed).json()["detail"]


def test_a_plaid_failure_is_logged_by_its_code(
    client: TestClient, db: Session, plaid: FakePlaid, logs: StringIO
) -> None:
    item = linked_bank(db)
    plaid.remove_error = PlaidError("INTERNAL_SERVER_ERROR")
    response = client.delete(f"/api/plaid/items/{item.id}?keep_history=true")
    assert response.status_code == 502
    assert response.json()["request_id"] == response.headers["X-Request-ID"]
    assert "PlaidError: Plaid could not complete the request (INTERNAL_SERVER_ERROR)" in (
        logs.getvalue()
    )


def test_a_bank_with_an_unreadable_connection_can_still_be_removed(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    item = linked_bank(db)
    assert client.get("/api/plaid/items").json()["items"][0]["readable"] is True
    lost = SecretStr(Fernet.generate_key().decode())
    use_settings(client, make_settings(token_encryption_key=lost))
    assert client.get("/api/plaid/items").json()["items"][0]["readable"] is False
    url = f"/api/plaid/items/{item.id}?keep_history=true"
    assert client.delete(url).status_code == 409
    assert client.delete(f"{url}&only_here=true").status_code == 204
    assert plaid.removed == []
    assert client.get("/api/plaid/items").json()["recorded_count"] == 1


def test_plaid_is_always_told_while_the_connection_can_be_read(
    client: TestClient, db: Session, plaid: FakePlaid
) -> None:
    item = linked_bank(db)
    url = f"/api/plaid/items/{item.id}?keep_history=true&only_here=true"
    assert client.delete(url).status_code == 204
    assert len(plaid.removed) == 1
