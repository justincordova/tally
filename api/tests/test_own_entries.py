"""What the user adds or sets by hand: transactions, dates, and bills."""

from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from factories import make_account, make_transaction
from fake_plaid import make_item
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.clock import add_months
from tally.models import Account, RecurringSeries, Transaction
from tally.models.enums import AccountType
from tally.recurring.service import refresh_recurring
from tally.services.default_categories import seed_categories

URL = "/api/transactions"
TODAY = date(2026, 12, 23)


def add(client: TestClient, account: Account, amount: str = "-1", **values: Any) -> Any:
    body = {
        "account_id": account.id,
        "amount": amount,
        "description": "Lunch",
        "date": "2026-12-20",
    }
    return client.post(URL, json=body | values)


def balance(db: Session, account: Account) -> Decimal | None:
    db.expire_all()
    return account.current_balance


@pytest.mark.parametrize(
    ("kind", "before", "after"),
    [(AccountType.DEPOSITORY, 100, 88), (AccountType.CREDIT, 100, 112)],
)
def test_an_added_transaction_moves_the_balance_until_it_is_deleted(
    client: TestClient, db: Session, kind: AccountType, before: int, after: int
) -> None:
    dining = seed_categories(db)["Dining"]
    account = make_account(db, type=kind, current_balance=before)
    db.commit()
    response = add(client, account, "-12", category_id=dining.id, notes="with Sam")
    assert response.status_code == 201
    row = response.json()
    assert (row["source"], row["reviewed"], row["notes"]) == ("manual", True, "with Sam")
    assert row["category"]["name"] == "Dining"
    assert balance(db, account) == after

    assert client.delete(f"{URL}/{row['id']}").status_code == 204
    assert balance(db, account) == before
    assert client.get(URL).json()["items"] == []


def test_the_balance_can_be_left_alone(client: TestClient, db: Session) -> None:
    account = make_account(db, current_balance=100)
    db.commit()
    row = add(client, account, "-12", change_balance=False).json()
    assert balance(db, account) == 100
    client.delete(f"{URL}/{row['id']}")
    assert balance(db, account) == 100


@pytest.mark.parametrize("values", [{"amount": "0"}, {"date": "2026-12-24"}, {"description": ""}])
def test_impossible_transactions_are_refused(
    client: TestClient, db: Session, values: dict[str, Any]
) -> None:
    account = make_account(db)
    db.commit()
    assert add(client, account, **values).status_code in (400, 422)
    assert db.scalars(select(Transaction)).all() == []


def test_bank_accounts_and_rows_are_left_to_the_bank(client: TestClient, db: Session) -> None:
    bank = make_account(db, plaid_item_id=make_item(db).id)
    row = make_transaction(db, bank, "-5")
    db.commit()
    assert add(client, bank, "-1").status_code == 400
    assert client.delete(f"{URL}/{row.id}").status_code == 400
    assert len(db.scalars(select(Transaction)).all()) == 1


def test_counting_in_another_month_moves_the_budget_but_not_the_bank_date(
    client: TestClient, db: Session
) -> None:
    dining = seed_categories(db)["Dining"]
    row = make_transaction(
        db, make_account(db), "-40", date(2026, 12, 1), user_category_id=dining.id
    )
    db.commit()

    def spent(month: str) -> str:
        body = client.get("/api/budgets", params={"month": month}).json()
        [found] = [item for item in body["categories"] if item["category_id"] == dining.id]
        return str(found["net_spending"])

    moved = client.patch(f"{URL}/{row.id}", json={"counted_on": "2026-11-30"}).json()
    assert (moved["effective_date"], moved["bank_date"]) == ("2026-11-30", "2026-12-01")
    assert (spent("2026-11"), spent("2026-12")) == ("40.00", "0.00")
    back = client.patch(f"{URL}/{row.id}", json={"counted_on": None}).json()
    assert (back["effective_date"], back["counted_on"]) == ("2026-12-01", None)
    assert (spent("2026-11"), spent("2026-12")) == ("0.00", "40.00")


def monthly(db: Session, account: Account, merchant: str, *amounts: str) -> list[Transaction]:
    """One charge on the 5th of each month, the last one in December."""
    return [
        make_transaction(
            db, account, amount, add_months(TODAY, -back).replace(day=5), merchant=merchant
        )
        for back, amount in zip(range(len(amounts) - 1, -1, -1), amounts, strict=True)
    ]


def repeat(client: TestClient, row: Transaction, **values: Any) -> Any:
    body = {
        "transaction_id": row.id,
        "cadence": "monthly",
        "amount": "-80.00",
        "next_date": "2027-01-05",
    }
    return client.post("/api/recurring", json=body | values)


def test_a_bill_set_by_hand_follows_its_next_charges(client: TestClient, db: Session) -> None:
    account = make_account(db)
    [row] = monthly(db, account, "Piano Lessons", "-80")
    db.commit()
    response = repeat(client, row)
    assert response.status_code == 201
    series = response.json()
    assert (series["manual"], series["status"]) == (True, "active")

    paid = make_transaction(db, account, "-85", date(2027, 1, 6), merchant="Piano Lessons")
    refresh_recurring(db, date(2027, 1, 7))
    saved = db.get_one(RecurringSeries, series["id"])
    assert (paid.recurring_series_id, saved.expected_amount) == (saved.id, -85)
    assert (saved.next_date.month, saved.status) == (2, "active")

    # Nothing arrives, and it keeps going instead of ending.
    refresh_recurring(db, date(2027, 6, 1))
    assert saved.next_date >= date(2027, 5, 5)
    assert saved.status == "active"


def test_it_takes_over_what_tally_found_and_gives_it_back(client: TestClient, db: Session) -> None:
    rows = monthly(db, make_account(db), "City Gym", *["-30"] * 5)
    refresh_recurring(db, TODAY)
    db.commit()
    [found] = client.get("/api/recurring").json()
    changed = repeat(client, rows[-1], amount="-35.00", next_date="2027-01-08").json()
    assert (changed["id"], changed["expected_amount"]) == (found["id"], "-35.00")
    assert len(client.get("/api/recurring").json()) == 1

    assert client.delete(f"/api/recurring/{changed['id']}").status_code == 204
    [again] = client.get("/api/recurring").json()
    assert (again["manual"], again["dismissed"]) == (False, True)
    assert again["expected_amount"] == "-30.00"
    assert client.delete(f"/api/recurring/{again['id']}").status_code == 400


def test_one_charge_of_a_varying_bill_does_not_list_it_twice(
    client: TestClient, db: Session
) -> None:
    rows = monthly(db, make_account(db), "Electric", "-80", "-88", "-83", "-90", "-84", "-86")
    refresh_recurring(db, TODAY)
    db.commit()
    assert repeat(client, rows[-1]).status_code == 201
    assert len(client.get("/api/recurring").json()) == 1


@pytest.mark.parametrize("values", [{"amount": "80.00"}, {"next_date": "2026-12-05"}])
def test_impossible_bills_are_refused(
    client: TestClient, db: Session, values: dict[str, Any]
) -> None:
    [row] = monthly(db, make_account(db), "Piano Lessons", "-80")
    db.commit()
    assert repeat(client, row, **values).status_code == 400
    assert client.get("/api/recurring").json() == []


def test_transfers_and_income_cannot_be_bills(client: TestClient, db: Session) -> None:
    transfer = seed_categories(db)["Transfer"]
    account = make_account(db)
    rows = [
        make_transaction(db, account, "-80", user_category_id=transfer.id),
        make_transaction(db, account, "80"),
    ]
    db.commit()
    assert [repeat(client, row).status_code for row in rows] == [400, 400]


def test_a_bill_removed_by_hand_stays_gone(client: TestClient, db: Session) -> None:
    rows = monthly(db, make_account(db), "City Gym", *["-30"] * 5)
    db.commit()
    series = repeat(client, rows[-1], amount="-30.00").json()
    client.delete(f"/api/recurring/{series['id']}")
    [found] = client.get("/api/recurring").json()
    assert (found["manual"], found["dismissed"]) == (False, True)


def test_a_bill_set_from_an_older_charge_links_the_later_ones(
    client: TestClient, db: Session
) -> None:
    rows = monthly(db, make_account(db), "Piano Lessons", "-80", "-80", "-80")
    db.commit()
    series = repeat(client, rows[0]).json()
    assert (series["last_date"], series["next_date"]) == ("2026-12-05", "2027-01-05")
    db.expire_all()
    assert {row.recurring_series_id for row in rows} == {series["id"]}


def test_a_bill_can_be_set_twice_from_one_transaction(client: TestClient, db: Session) -> None:
    [row] = monthly(db, make_account(db), "Piano Lessons", "-80")
    db.commit()
    first = repeat(client, row).json()
    second = repeat(client, row, cadence="weekly", next_date="2026-12-28")
    assert (second.status_code, second.json()["id"]) == (201, first["id"])


def test_a_weekly_bill_can_skip_a_week(client: TestClient, db: Session) -> None:
    account = make_account(db)
    row = make_transaction(db, account, "-20", date(2026, 12, 1), merchant="Farm Box")
    db.commit()
    repeat(client, row, cadence="weekly", amount="-20.00", next_date="2026-12-08")
    later = make_transaction(db, account, "-20", date(2026, 12, 15), merchant="Farm Box")
    refresh_recurring(db, TODAY)
    saved = db.scalars(select(RecurringSeries)).one()
    assert later.recurring_series_id == saved.id
    assert (saved.last_date, saved.next_date) == (date(2026, 12, 15), date(2026, 12, 22))


@pytest.mark.parametrize(("others", "linked"), [(0, True), (1, False)])
def test_a_big_change_counts_only_when_there_is_no_doubt(
    client: TestClient, db: Session, others: int, linked: bool
) -> None:
    account = make_account(db)
    [row] = monthly(db, account, "Electric", "-80")
    db.commit()
    repeat(client, row)
    bill = make_transaction(db, account, "-120", date(2027, 1, 6), merchant="Electric")
    for _ in range(others):
        make_transaction(db, account, "-118", date(2027, 1, 3), merchant="Electric")
    refresh_recurring(db, date(2027, 1, 8))
    assert (bill.recurring_series_id is not None) == linked


def test_a_bill_on_the_31st_returns_to_it_after_short_months(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    row = make_transaction(db, account, "-900", date(2026, 10, 31), merchant="Landlord")
    db.commit()
    repeat(client, row, amount="-900.00", next_date="2026-11-30")
    make_transaction(db, account, "-900", date(2026, 11, 30), merchant="Landlord")
    refresh_recurring(db, date(2026, 12, 1))
    assert db.scalars(select(RecurringSeries)).one().next_date == date(2026, 12, 31)


def test_a_bill_goes_with_its_only_transaction_but_not_while_that_is_excluded(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    db.commit()
    row_id = add(client, account, "-80").json()["id"]
    row = db.get_one(Transaction, row_id)
    repeat(client, row)
    client.patch(f"{URL}/{row_id}", json={"excluded": True})
    assert len(client.get("/api/recurring").json()) == 1
    client.patch(f"{URL}/{row_id}", json={"excluded": False})
    assert client.get(f"{URL}/{row_id}").json()["recurring_series_id"] is not None
    client.delete(f"{URL}/{row_id}")
    assert client.get("/api/recurring").json() == []


def test_a_bill_tally_found_can_be_corrected_in_place(client: TestClient, db: Session) -> None:
    monthly(db, make_account(db), "Oak Rentals", "-1400", "-1400", "-1400", "-1400")
    refresh_recurring(db, TODAY)
    db.commit()
    [found] = client.get("/api/recurring").json()
    plan = {"cadence": "monthly", "amount": "-1450", "next_date": "2027-01-02"}
    response = client.put(f"/api/recurring/{found['id']}", json=plan)
    assert response.status_code == 200
    [saved] = client.get("/api/recurring").json()
    assert (saved["id"], saved["manual"]) == (found["id"], True)
    assert (saved["expected_amount"], saved["next_date"]) == ("-1450.00", "2027-01-02")
    # A second correction changes the same bill.
    client.put(f"/api/recurring/{found['id']}", json=plan | {"cadence": "yearly"})
    [again] = client.get("/api/recurring").json()
    assert (again["id"], again["cadence"]) == (found["id"], "yearly")
    assert client.put("/api/recurring/999", json=plan).status_code == 404


def test_stopping_one_of_two_bills_from_a_merchant_keeps_the_other(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    [phone] = monthly(db, account, "Telecom", "-80")
    internet = make_transaction(db, account, "-45", date(2026, 12, 12), merchant="Telecom")
    db.commit()
    first = repeat(client, phone).json()
    second = repeat(client, internet, amount="-45.00", next_date="2027-01-12").json()
    assert client.delete(f"/api/recurring/{first['id']}").status_code == 204
    [left] = client.get("/api/recurring").json()
    assert (left["id"], left["dismissed"]) == (second["id"], False)


def test_deleting_the_latest_payment_makes_the_bill_due_again(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    [row] = monthly(db, account, "Lunch", "-80")
    row.posted_date = row.effective_date = date(2026, 11, 20)
    db.commit()
    repeat(client, row, next_date="2026-12-20")
    paid = add(client, account, "-85").json()
    [series] = client.get("/api/recurring").json()
    assert (series["last_date"], series["next_date"]) == ("2026-12-20", "2027-01-20")
    client.delete(f"{URL}/{paid['id']}")
    [series] = client.get("/api/recurring").json()
    assert (series["last_date"], series["next_date"]) == ("2026-11-20", "2026-12-20")
    assert series["expected_amount"] == "-80.00"


def test_a_corrected_balance_stays_when_an_older_entry_is_deleted(
    client: TestClient, db: Session
) -> None:
    account = make_account(db, current_balance=100)
    db.commit()
    path = f"/api/accounts/{account.id}"
    row = add(client, account, "-12").json()
    client.patch(path, json={"current_balance": "88", "name": "Wallet"})
    client.delete(f"{URL}/{row['id']}")
    assert balance(db, account) == 100
    row = add(client, account, "-12").json()
    client.patch(path, json={"current_balance": "50"})
    client.delete(f"{URL}/{row['id']}")
    assert balance(db, account) == 50


def test_a_bill_is_left_out_while_its_account_is_hidden(client: TestClient, db: Session) -> None:
    account = make_account(db)
    [row] = monthly(db, account, "Piano Lessons", "-80")
    db.commit()
    repeat(client, row, next_date="2026-12-28")

    def shown() -> tuple[int, int]:
        bills = client.get("/api/dashboard").json()["bills_due"]
        return len(client.get("/api/recurring").json()), len(bills)

    assert shown() == (1, 1)
    client.patch(f"/api/accounts/{account.id}", json={"hidden": True})
    assert shown() == (0, 0)
    client.patch(f"/api/accounts/{account.id}", json={"hidden": False})
    assert shown() == (1, 1)


def test_price_changes_are_noticed_on_steady_bills_only(client: TestClient, db: Session) -> None:
    account = make_account(db)
    steady = monthly(db, account, "Piano Lessons", "-80", "-80")
    varying = monthly(db, account, "Electric", "-80", "-95")
    db.commit()
    first = repeat(client, steady[-1]).json()["id"]
    second = repeat(client, varying[-1], amount="-95.00").json()["id"]
    for merchant in ("Piano Lessons", "Electric"):
        make_transaction(db, account, "-90", date(2027, 1, 5), merchant=merchant)
    refresh_recurring(db, date(2027, 1, 8))
    bill = db.get_one(RecurringSeries, first)
    assert (bill.previous_amount, bill.price_changed_on) == (-80, date(2027, 1, 5))
    assert db.get_one(RecurringSeries, second).previous_amount is None


def test_a_next_date_far_away_is_refused(client: TestClient, db: Session) -> None:
    [row] = monthly(db, make_account(db), "Piano Lessons", "-80")
    db.commit()
    response = repeat(client, row, cadence="weekly", next_date="9999-12-31")
    assert (response.status_code, "two years" in response.json()["detail"]) == (400, True)
