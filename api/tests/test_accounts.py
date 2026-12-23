from datetime import date
from decimal import Decimal

from factories import make_account
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.clock import DEMO_TODAY
from tally.models import BalanceSnapshot, PlaidItem
from tally.models.enums import AccountType

URL = "/api/accounts"


def make_item(db: Session) -> PlaidItem:
    item = PlaidItem(
        provider_item_id="item", encrypted_access_token="x", institution_name="First Bank"
    )
    db.add(item)
    db.flush()
    return item


def snapshots(db: Session) -> list[tuple[date, Decimal]]:
    rows = db.scalars(select(BalanceSnapshot).order_by(BalanceSnapshot.date))
    return [(row.date, row.balance) for row in rows]


def test_list_shows_institution_and_status(client: TestClient, db: Session) -> None:
    make_account(db, name="Old", closed_at=date(2026, 1, 1))
    make_account(
        db, name="Visa", type=AccountType.CREDIT, plaid_item_id=make_item(db).id, hidden=True
    )
    db.commit()
    visa, old = client.get(URL).json()
    assert (visa["name"], visa["institution_name"]) == ("Visa", "First Bank")
    assert (visa["is_liability"], visa["hidden"], visa["current_balance"]) == (True, True, None)
    assert (old["closed_at"], old["is_liability"]) == ("2026-01-01", False)
    assert (old["institution_name"], old["plaid_item_id"]) == (None, None)


def test_new_csv_account_records_its_starting_balance(client: TestClient, db: Session) -> None:
    body = {"name": " Savings ", "type": "depository", "current_balance": "250.5"}
    response = client.post(URL, json=body)
    assert response.status_code == 201
    created = response.json()
    assert (created["name"], created["currency"]) == ("Savings", "USD")
    assert created["current_balance"] == "250.50"
    assert snapshots(db) == [(DEMO_TODAY, Decimal("250.50"))]


def test_float_balance_is_rejected(client: TestClient) -> None:
    body = {"name": "Savings", "type": "depository", "current_balance": 250.5}
    assert client.post(URL, json=body).status_code == 422


def test_last_balance_of_the_day_wins(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.add(BalanceSnapshot(account_id=account.id, date=date(2026, 12, 1), balance=Decimal("5")))
    db.commit()
    for balance in ("10", "20"):
        response = client.patch(f"{URL}/{account.id}", json={"current_balance": balance})
    assert response.json()["current_balance"] == "20.00"
    assert snapshots(db) == [(date(2026, 12, 1), Decimal("5.00")), (DEMO_TODAY, Decimal("20.00"))]


def test_plaid_account_can_be_renamed_and_hidden_but_not_rebalanced(
    client: TestClient, db: Session
) -> None:
    account = make_account(db, plaid_item_id=make_item(db).id)
    db.commit()
    url = f"{URL}/{account.id}"
    renamed = client.patch(url, json={"name": "Everyday", "hidden": True}).json()
    assert (renamed["name"], renamed["hidden"]) == ("Everyday", True)
    rejected = client.patch(url, json={"name": "Other", "current_balance": "1"})
    assert rejected.status_code == 400
    assert client.get(URL).json()[0]["name"] == "Everyday"
    assert snapshots(db) == []


def test_unknown_account_is_not_found(client: TestClient) -> None:
    assert client.patch(f"{URL}/9", json={"name": "x"}).status_code == 404
