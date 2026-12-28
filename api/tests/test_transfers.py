from datetime import date
from typing import Any

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.models import Account, Category
from tally.models.enums import AccountType
from tally.services.default_categories import seed_categories


@pytest.fixture
def categories(db: Session) -> dict[str, Category]:
    return seed_categories(db)


@pytest.fixture
def accounts(db: Session, categories: dict[str, Category]) -> tuple[Account, Account]:
    return make_account(db), make_account(db, name="Savings")


def pairs(client: TestClient, db: Session) -> list[tuple[int, int, str]]:
    db.commit()
    return [
        (pair["money_out"]["id"], pair["money_in"]["id"], pair["category"]["name"])
        for pair in client.get("/api/transactions/transfer-pairs").json()
    ]


def test_opposite_amounts_in_two_accounts_are_a_pair(
    client: TestClient, db: Session, accounts: tuple[Account, Account]
) -> None:
    checking, savings = accounts
    sent = make_transaction(db, checking, "-200", date(2026, 12, 1))
    make_transaction(db, savings, "200", date(2026, 12, 4))
    near = make_transaction(db, savings, "200", date(2026, 12, 2))
    assert pairs(client, db) == [(sent.id, near.id, "Transfer")]


def test_a_card_payment_gets_the_card_payment_category(
    client: TestClient, db: Session, accounts: tuple[Account, Account]
) -> None:
    card = make_account(db, name="Card", type=AccountType.CREDIT)
    sent = make_transaction(db, accounts[0], "-75")
    paid = make_transaction(db, card, "75")
    assert pairs(client, db) == [(sent.id, paid.id, "Credit card payment")]


@pytest.mark.parametrize(
    "values",
    [
        {"day": date(2026, 12, 5)},
        {"amount": "200.01"},
        {"excluded": True},
        {"removed_at": utc_now()},
    ],
)
def test_unlikely_pairs_are_not_suggested(
    client: TestClient, db: Session, accounts: tuple[Account, Account], values: dict[str, Any]
) -> None:
    make_transaction(db, accounts[0], "-200", date(2026, 12, 1))
    make_transaction(db, accounts[1], **{"amount": "200", "day": date(2026, 12, 1), **values})
    # The same account and another currency don't match either.
    make_transaction(db, accounts[0], "200", date(2026, 12, 1))
    euros = make_account(db, name="Euros", currency="EUR")
    make_transaction(db, euros, "200", date(2026, 12, 1))
    assert pairs(client, db) == []


def test_a_pair_is_gone_once_it_is_marked_or_reviewed(
    client: TestClient,
    db: Session,
    accounts: tuple[Account, Account],
    categories: dict[str, Category],
) -> None:
    rows = [make_transaction(db, accounts[0], "-9"), make_transaction(db, accounts[1], "9")]
    transfer = categories["Transfer"]
    rows[0].user_category_id = transfer.id
    assert len(pairs(client, db)) == 1
    rows[1].user_category_id = transfer.id
    assert pairs(client, db) == []
    rows[1].user_category_id = None
    for row in rows:
        row.reviewed_at = utc_now()
    assert pairs(client, db) == []


def test_history_that_arrived_reviewed_is_still_suggested(
    client: TestClient, db: Session, accounts: tuple[Account, Account]
) -> None:
    old = {"reviewed_at": utc_now(), "auto_reviewed": True}
    sent = make_transaction(db, accounts[0], "-200", date(2026, 3, 1), **old)
    received = make_transaction(db, accounts[1], "200", date(2026, 3, 1), **old)
    assert len(pairs(client, db)) == 1

    def review(**values: bool) -> None:
        for row in (sent, received):
            path = f"/api/transactions/{row.id}"
            assert client.patch(path, json={"reviewed": True, **values}).status_code == 200

    review()
    assert pairs(client, db) == []
    review(auto_reviewed=True)
    assert len(pairs(client, db)) == 1


def test_a_transfer_every_day_pairs_up_by_date(
    client: TestClient, db: Session, accounts: tuple[Account, Account]
) -> None:
    days = [date(2026, 12, day) for day in (1, 2, 3)]
    sent = [make_transaction(db, accounts[0], "-50", day) for day in days]
    received = [make_transaction(db, accounts[1], "50", day) for day in days[:2]]
    assert [pair[:2] for pair in pairs(client, db)] == [
        (sent[1].id, received[1].id),
        (sent[0].id, received[0].id),
    ]


def test_a_card_purchase_and_money_from_a_friend_are_not_a_transfer(
    client: TestClient,
    db: Session,
    accounts: tuple[Account, Account],
    categories: dict[str, Category],
) -> None:
    card = make_account(db, name="Card", type=AccountType.CREDIT)
    dinner = make_transaction(db, card, "-60")
    friend = make_transaction(db, accounts[0], "60")
    assert pairs(client, db) == []
    # A cash advance that the bank calls a transfer still matches.
    dinner.plaid_category_id = categories["Transfer"].id
    assert pairs(client, db) == [(dinner.id, friend.id, "Transfer")]


def test_reviewing_everything_before_a_date_leaves_suggested_transfers(
    client: TestClient, db: Session, accounts: tuple[Account, Account]
) -> None:
    sent = make_transaction(db, accounts[0], "-200", date(2026, 11, 30))
    received = make_transaction(db, accounts[1], "200", date(2026, 12, 1))
    make_transaction(db, accounts[0], "-7", date(2026, 11, 30))
    db.commit()
    result = client.post("/api/transactions/review", json={"before": "2026-12-01"}).json()
    assert result == {"reviewed": 1, "remaining": 2}
    assert pairs(client, db) == [(sent.id, received.id, "Transfer")]


def test_turning_down_a_wrong_pair_reveals_the_right_one(
    client: TestClient, db: Session, accounts: tuple[Account, Account]
) -> None:
    sent = make_transaction(db, accounts[0], "-50", date(2026, 12, 1))
    wrong = make_transaction(db, accounts[1], "50", date(2026, 12, 1))
    right = make_transaction(db, accounts[1], "50", date(2026, 12, 3))
    assert [pair[:2] for pair in pairs(client, db)] == [(sent.id, wrong.id)]
    for row in (sent, wrong):
        client.patch(f"/api/transactions/{row.id}", json={"reviewed": True})
    assert [pair[:2] for pair in pairs(client, db)] == [(sent.id, right.id)]
