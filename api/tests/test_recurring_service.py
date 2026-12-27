from datetime import date
from decimal import Decimal

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.clock import add_months, utc_now
from tally.config import get_settings
from tally.models import Account, RecurringSeries, Transaction, TransactionSplit
from tally.models.enums import AccountType, SeriesStatus
from tally.recurring import service
from tally.recurring.service import refresh_recurring
from tally.recurring.types import Charge
from tally.services.default_categories import seed_categories
from tally.services.locks import sync_lock
from tally.services.scheduler import recurring_job

TODAY = date(2026, 12, 23)


def add_monthly(
    db: Session, account: Account, merchant: str = "Gym", amount: str = "-30", **values: object
) -> list[Transaction]:
    return [
        make_transaction(db, account, amount, date(2026, month, 5), merchant=merchant, **values)
        for month in range(7, 13)
    ]


def all_series(db: Session) -> list[RecurringSeries]:
    return list(db.scalars(select(RecurringSeries).order_by(RecurringSeries.id)))


def test_refresh_links_charges_and_repeats_without_duplicates(db: Session) -> None:
    rows = add_monthly(db, make_account(db))
    refresh_recurring(db, TODAY)
    refresh_recurring(db, TODAY)
    [series] = all_series(db)
    assert series.next_date == date(2027, 1, 5)
    assert series.expected_amount == Decimal("-30")
    assert {row.recurring_series_id for row in rows} == {series.id}


def test_refresh_keeps_a_dismissal_and_records_a_price_change(db: Session) -> None:
    account = make_account(db)
    add_monthly(db, account)
    refresh_recurring(db, TODAY)
    all_series(db)[0].dismissed = True
    make_transaction(db, account, "-35", date(2027, 1, 5), merchant="Gym")
    refresh_recurring(db, date(2027, 1, 6))
    [series] = all_series(db)
    assert series.dismissed
    assert (series.previous_amount, series.expected_amount) == (Decimal("-30"), Decimal("-35"))
    assert series.price_changed_on == date(2027, 1, 5)


def test_vanished_series_is_deleted_unless_dismissed(db: Session) -> None:
    rows = add_monthly(db, make_account(db))
    refresh_recurring(db, TODAY)
    for row in rows[1:]:
        row.excluded = True
    refresh_recurring(db, TODAY)
    assert all_series(db) == []
    assert {row.recurring_series_id for row in rows} == {None}

    for row in rows:
        row.excluded = False
    refresh_recurring(db, TODAY)
    all_series(db)[0].dismissed = True
    for row in rows[1:]:
        row.excluded = True
    refresh_recurring(db, TODAY)
    [series] = all_series(db)
    assert (series.dismissed, series.status) == (True, SeriesStatus.ENDED)


def test_overdue_series_ends_and_can_become_active_again(db: Session) -> None:
    account = make_account(db)
    add_monthly(db, account)
    refresh_recurring(db, date(2027, 2, 1))
    assert all_series(db)[0].status == SeriesStatus.ENDED
    make_transaction(db, account, "-30", date(2027, 1, 8), merchant="Gym")
    refresh_recurring(db, date(2027, 1, 16))
    assert [series.status for series in all_series(db)] == [SeriesStatus.ACTIVE]


def test_rows_that_do_not_count_are_ignored(db: Session) -> None:
    transfer = seed_categories(db)["Transfer"]
    account = make_account(db)
    add_monthly(db, account, "Savings", user_category_id=transfer.id)
    add_monthly(db, account, "Removed", removed_at=utc_now())
    add_monthly(db, account, "Payroll", "2000")
    add_monthly(db, make_account(db, hidden=True), "Hidden")
    add_monthly(db, make_account(db, currency="EUR"), "Foreign")
    add_monthly(db, make_account(db, type=AccountType.LOAN), "Loan")
    refresh_recurring(db, TODAY)
    assert all_series(db) == []


def test_split_transaction_is_one_charge_at_its_full_amount(db: Session) -> None:
    categories = seed_categories(db)
    for row in add_monthly(db, make_account(db), "Landlord", "-1450"):
        row.splits = [
            TransactionSplit(category_id=categories["Rent"].id, amount=Decimal("-1400")),
            TransactionSplit(category_id=categories["Transfer"].id, amount=Decimal("-50")),
        ]
    refresh_recurring(db, TODAY)
    assert [series.expected_amount for series in all_series(db)] == [Decimal("-1450")]


def test_description_is_used_without_a_merchant(db: Session) -> None:
    account = make_account(db)
    for month in range(8, 13):
        day = date(2026, month, 5)
        make_transaction(db, account, "-30", day, description=f"SQ *GYM #{month}00")
    refresh_recurring(db, TODAY)
    assert [series.merchant_key for series in all_series(db)] == ["gym"]


def test_list_and_dismiss(client: TestClient, db: Session) -> None:
    add_monthly(db, make_account(db))
    refresh_recurring(db, TODAY)
    db.commit()
    [row] = client.get("/api/recurring").json()
    assert row["expected_amount"] == "-30.00"
    assert (row["cadence"], row["status"], row["dismissed"]) == ("monthly", "active", False)

    response = client.patch(f"/api/recurring/{row['id']}", json={"dismissed": True})
    assert response.json()["dismissed"] is True
    assert client.get("/api/recurring").json()[0]["dismissed"] is True
    assert client.patch("/api/recurring/999", json={"dismissed": True}).status_code == 404
    assert client.patch(f"/api/recurring/{row['id']}", json={}).status_code == 422


@pytest.mark.parametrize("known_since, is_new", [(date(2026, 1, 1), True), (None, False)])
def test_a_series_is_new_only_when_the_account_has_older_history(
    client: TestClient, db: Session, known_since: date | None, is_new: bool
) -> None:
    account = make_account(db)
    if known_since:
        make_transaction(db, account, "-4", known_since, merchant="Corner Market")
    for month in (10, 11, 12):
        make_transaction(db, account, "-9", date(2026, month, 5), merchant="Zine Club")
    refresh_recurring(db, TODAY)
    db.commit()
    [row] = client.get("/api/recurring").json()
    assert row["is_new"] is is_new


@pytest.mark.parametrize("older", [1, 24])
def test_dismissal_survives_older_history_with_another_spelling(db: Session, older: int) -> None:
    account = make_account(db)
    add_monthly(db, account, "Planet Fitness")
    refresh_recurring(db, TODAY)
    all_series(db)[0].dismissed = True
    for months in range(older):
        day = add_months(date(2026, 6, 1), -months).replace(day=5)
        make_transaction(db, account, "-30", day, merchant="Planet Fitnes")
    refresh_recurring(db, TODAY)
    [series] = all_series(db)
    assert series.dismissed
    assert (series.merchant_key, series.status) == ("planet fitnes", SeriesStatus.ACTIVE)


def test_category_changes_update_recurring_charges(client: TestClient, db: Session) -> None:
    transfer = seed_categories(db)["Transfer"]
    shopping = seed_categories(db)["Shopping"]
    rows = add_monthly(db, make_account(db), "Broker")
    refresh_recurring(db, TODAY)
    db.commit()

    def count() -> int:
        return len(client.get("/api/recurring").json())

    rule = {"field": "merchant", "match": "equals", "value": "Broker", "category_id": transfer.id}
    created = client.post("/api/rules", json=rule).json()
    assert count() == 0
    client.patch(f"/api/rules/{created['id']}", json={"category_id": shopping.id})
    assert count() == 1
    client.patch(f"/api/categories/{shopping.id}", json={"kind": "transfer"})
    assert count() == 0
    client.delete(f"/api/rules/{created['id']}")
    assert count() == 1
    for row in rows:
        halves = [{"category_id": transfer.id, "amount": "-15"}] * 2
        client.put(f"/api/transactions/{row.id}/splits", json={"splits": halves})
    assert count() == 0


def test_an_edit_during_another_refresh_is_picked_up_when_it_ends(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    rows = add_monthly(db, make_account(db))
    db.commit()
    load = service.load_charges
    reads = []

    def load_then_edit(session: Session) -> list[Charge]:
        charges = load(session)
        reads.append(1)
        if len(reads) == 1:
            client.patch(f"/api/transactions/{rows[0].id}", json={"excluded": True})
        return charges

    monkeypatch.setattr(service, "load_charges", load_then_edit)
    client.patch(f"/api/transactions/{rows[1].id}", json={"excluded": True})
    assert len(reads) == 2
    linked = select(Transaction.id).where(Transaction.recurring_series_id.is_not(None))
    assert set(db.scalars(linked)) == {row.id for row in rows[2:]}


def test_edit_during_a_sync_is_caught_up_by_the_scheduler(client: TestClient, db: Session) -> None:
    rows = add_monthly(db, make_account(db), "Gym")
    db.commit()
    job = recurring_job(get_settings())
    job()
    with sync_lock(1):
        for row in rows:
            client.patch(f"/api/transactions/{row.id}", json={"excluded": True})
    [before] = client.get("/api/recurring").json()
    assert before["status"] == "active"
    job()
    assert client.get("/api/recurring").json() == []


def test_long_cadences_are_saved_and_spread_over_months(client: TestClient, db: Session) -> None:
    account = make_account(db)
    for month in (1, 6, 12):
        day = date(2025, 12, 5) if month == 1 else date(2026, month, 5)
        make_transaction(db, account, "-600", day, merchant="Insurer")
    for month in (3, 6, 9, 12):
        make_transaction(db, account, "-30", date(2026, month, 5), merchant="Ledgerly")
    refresh_recurring(db, TODAY)
    db.commit()
    found = {row["cadence"]: row["monthly_amount"] for row in client.get("/api/recurring").json()}
    assert found == {"quarterly": "-10.00", "half_yearly": "-100.00"}
