from datetime import date
from decimal import Decimal

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from tally.db import get_engine
from tally.models import Account, Budget, Category, TransactionSplit
from tally.models.enums import CategoryKind
from tally.recurring.service import refresh_recurring
from tally.services.budgets import (
    BudgetStatus,
    CategoryBudget,
    average_income,
    budget_status,
    read_month,
    set_budget,
)
from tally.services.default_categories import seed_categories

OCT, NOV, DEC, JAN = date(2026, 10, 1), date(2026, 11, 1), date(2026, 12, 1), date(2027, 1, 1)


@pytest.fixture
def account(db: Session) -> Account:
    return make_account(db)


@pytest.fixture
def dining(db: Session) -> Category:
    return seed_categories(db)["Dining"]


def spend(db: Session, account: Account, category: Category, amount: str, month: date) -> None:
    day = month.replace(day=10)
    make_transaction(db, account, amount, day, user_category_id=category.id)


def read(db: Session, category: Category, month: date, today: date | None = None) -> CategoryBudget:
    result = read_month(db, month, today or month)
    return next(row for row in result.categories if row.category.id == category.id)


@pytest.mark.parametrize(("spent", "expected"), [("-350", "450"), ("-450", "350")])
def test_leftovers_and_overspending_carry_forward(
    db: Session, account: Account, dining: Category, spent: str, expected: str
) -> None:
    dining.rollover_from = NOV
    set_budget(db, dining.id, NOV, Decimal(400))
    spend(db, account, dining, spent, NOV)
    assert read(db, dining, NOV).carry == 0
    assert read(db, dining, DEC).available == Decimal(expected)


def test_correcting_an_old_month_changes_later_ones(
    db: Session, account: Account, dining: Category
) -> None:
    dining.rollover_from = OCT
    set_budget(db, dining.id, OCT, Decimal(400))
    spend(db, account, dining, "-300", OCT)
    assert read(db, dining, DEC).carry == Decimal(500)
    spend(db, account, dining, "-50", OCT)
    assert read(db, dining, DEC).carry == Decimal(450)


def test_carry_starts_at_the_later_of_rollover_and_first_budget(
    db: Session, dining: Category
) -> None:
    set_budget(db, dining.id, OCT, Decimal(100))
    assert read(db, dining, DEC).carry == 0
    dining.rollover_from = NOV
    assert read(db, dining, OCT).carry == 0
    assert read(db, dining, DEC).carry == Decimal(100)
    dining.rollover_from = date(2026, 1, 1)
    assert read(db, dining, DEC).carry == Decimal(200)
    dining.rollover_from = None
    assert read(db, dining, DEC).carry == 0


def test_month_without_a_budget_resets_carry(
    db: Session, account: Account, dining: Category
) -> None:
    dining.rollover_from = OCT
    set_budget(db, dining.id, OCT, Decimal(100))
    set_budget(db, dining.id, NOV, None)
    set_budget(db, dining.id, DEC, Decimal(80))
    spend(db, account, dining, "-30", NOV)
    stopped = read(db, dining, NOV)
    assert (stopped.budget, stopped.available, stopped.status) == (None, None, None)
    assert read_month(db, NOV, NOV).unbudgeted_spending == Decimal(30)
    assert read(db, dining, DEC).carry == 0
    assert read(db, dining, JAN).carry == Decimal(80)


def test_amount_applies_until_a_later_row(db: Session, dining: Category) -> None:
    set_budget(db, dining.id, OCT, Decimal(100))
    set_budget(db, dining.id, DEC, Decimal(150))
    amounts = [read(db, dining, month).budget for month in (date(2026, 9, 1), OCT, NOV, DEC, JAN)]
    assert amounts == [None, 100, 100, 150, 150]
    set_budget(db, dining.id, DEC, Decimal(175))
    assert read(db, dining, DEC).budget == Decimal(175)


def test_refunds_and_splits_count_in_their_category(
    db: Session, account: Account, dining: Category
) -> None:
    groceries = seed_categories(db)["Groceries"]
    set_budget(db, dining.id, DEC, Decimal(100))
    transaction = make_transaction(db, account, "-90", user_category_id=groceries.id)
    transaction.splits = [
        TransactionSplit(category_id=dining.id, amount=Decimal(-60)),
        TransactionSplit(category_id=groceries.id, amount=Decimal(-30)),
    ]
    spend(db, account, dining, "20", DEC)
    make_transaction(db, account, "-7")
    result = read_month(db, DEC, DEC)
    assert read(db, dining, DEC).left == Decimal(60)
    assert (result.net_spending, result.left) == (Decimal(40), Decimal(60))
    # Groceries has no budget, and $7 is uncategorized.
    assert result.unbudgeted_spending == Decimal(37)


@pytest.mark.parametrize(
    ("available", "spent", "expected"),
    [
        ("100", "89.99", BudgetStatus.ON_TRACK),
        ("100", "90", BudgetStatus.CLOSE),
        ("100", "100", BudgetStatus.CLOSE),
        ("100", "100.01", BudgetStatus.OVER),
        ("0", "0", BudgetStatus.ON_TRACK),
        ("0", "0.01", BudgetStatus.OVER),
        ("-50", "1", BudgetStatus.OVER),
        ("-50", "0", BudgetStatus.OVER),
    ],
)
def test_budget_status(available: str, spent: str, expected: BudgetStatus) -> None:
    assert budget_status(Decimal(available), Decimal(spent)) is expected


def test_recent_average_starts_with_the_first_spending(
    db: Session, account: Account, dining: Category
) -> None:
    assert read(db, dining, DEC).recent_average is None
    spend(db, account, dining, "-300", OCT)
    assert read(db, dining, DEC).recent_average == 150
    spend(db, account, dining, "-100", date(2026, 9, 1))
    spend(db, account, dining, "-900", date(2026, 8, 1))
    spend(db, account, dining, "-777", DEC)
    assert read(db, dining, DEC).recent_average == Decimal("133.33")
    # December isn't over, so planning January uses the same months.
    january = read(db, dining, date(2027, 1, 1), today=date(2026, 12, 23))
    assert january.recent_average == Decimal("133.33")


def test_average_income_uses_finished_months_since_the_first_income(
    client: TestClient, db: Session, account: Account
) -> None:
    categories = seed_categories(db)
    paycheck = next(row for row in categories.values() if row.kind == CategoryKind.INCOME)
    transfer = next(row for row in categories.values() if row.kind == CategoryKind.TRANSFER)
    today = date(2026, 12, 23)
    assert average_income(db, DEC, today) is None
    for amount, day, category in (
        ("3000", OCT, paycheck),
        ("2000", date(2026, 11, 13), paycheck),
        ("900", date(2026, 11, 14), transfer),
        ("5000", DEC, paycheck),
    ):
        make_transaction(db, account, amount, day, user_category_id=category.id)
    assert average_income(db, DEC, today) == 2500
    assert average_income(db, date(2027, 1, 1), today) == 2500


def test_query_count_does_not_grow_with_history(db: Session, account: Account) -> None:
    categories = seed_categories(db)
    for name in ("Dining", "Groceries", "Coffee"):
        categories[name].rollover_from = date(2024, 1, 1)
        db.add(Budget(category_id=categories[name].id, month=date(2024, 1, 1), amount=Decimal(50)))
    db.flush()
    statements: list[str] = []

    def count(*args: object) -> None:
        statements.append(str(args[2]))

    event.listen(get_engine(), "before_cursor_execute", count)
    try:
        assert read(db, categories["Dining"], DEC).carry == Decimal(50 * 35)
    finally:
        event.remove(get_engine(), "before_cursor_execute", count)
    assert len(statements) == 4


def test_empty_database_has_empty_month(client: TestClient) -> None:
    body = client.get("/api/budgets", params={"month": "2026-12"}).json()
    assert body == {
        "month": "2026-12",
        "available": "0.00",
        "net_spending": "0.00",
        "left": "0.00",
        "unbudgeted_spending": "0.00",
        "average_income": None,
        "bills": [],
        "categories": [],
    }


def test_set_and_stop_a_budget_over_http(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    db.commit()
    url = f"/api/budgets/{dining.id}"
    body = client.put(url, json={"month": "2026-12", "amount": "400.00"}).json()
    row = next(row for row in body["categories"] if row["category_id"] == dining.id)
    assert (row["budget"], row["left"], row["status"]) == ("400.00", "400.00", "on_track")
    body = client.put(url, json={"month": "2027-01", "amount": None}).json()
    row = next(row for row in body["categories"] if row["category_id"] == dining.id)
    assert row["budget"] is None
    # The default month is the current one, where the budget still applies.
    assert client.get("/api/budgets").json()["available"] == "400.00"


def test_invalid_budgets_are_rejected(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    db.commit()
    december = {"month": "2026-12", "amount": "5"}
    for name in ("Paycheck", "Transfer"):
        assert client.put(f"/api/budgets/{categories[name].id}", json=december).status_code == 400
    url = f"/api/budgets/{categories['Dining'].id}"
    assert client.put(url, json={**december, "amount": "-5"}).status_code == 400
    assert client.put(url, json={**december, "amount": 5}).status_code == 422
    assert client.put(url, json={**december, "month": "2026-13"}).status_code == 422
    assert client.put("/api/budgets/999", json=december).status_code == 404
    assert client.get("/api/budgets", params={"month": "soon"}).status_code == 422


def test_clearing_a_month_brings_back_the_earlier_amount(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    db.commit()
    path = f"/api/budgets/{dining.id}"
    client.put(path, json={"month": "2026-01", "amount": "360"})

    def row(month: str) -> tuple[str | None, bool]:
        rows = client.get("/api/budgets", params={"month": month}).json()["categories"]
        found = next(row for row in rows if row["category_id"] == dining.id)
        return found["budget"], found["set_this_month"]

    client.put(path, json={"month": "2027-02", "amount": "400"})
    assert row("2027-02") == ("400.00", True)
    assert client.delete(path, params={"month": "2027-02"}).status_code == 200
    assert row("2027-02") == ("360.00", False)
    client.put(path, json={"month": "2026-12", "amount": "420"})
    assert row("2027-02") == ("420.00", False)


def test_an_occasional_expense_is_spread_over_the_year(
    db: Session, account: Account, dining: Category
) -> None:
    make_transaction(db, account, "-1", date(2025, 6, 1))
    spend(db, account, dining, "-1200", NOV)
    assert read(db, dining, DEC).recent_average == 100
    # Spending in most recent months is a habit, so only those months count.
    spend(db, account, dining, "-300", OCT)
    assert read(db, dining, DEC).recent_average == 500


def test_an_amount_can_apply_to_one_month(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    db.commit()
    path = f"/api/budgets/{dining.id}"

    def amounts() -> list[str | None]:
        return [
            next(
                row["budget"]
                for row in client.get("/api/budgets", params={"month": month}).json()["categories"]
                if row["category_id"] == dining.id
            )
            for month in ("2026-11", "2026-12", "2027-01")
        ]

    client.put(path, json={"month": "2026-11", "amount": "300"})
    client.put(path, json={"month": "2026-12", "amount": "500", "only_this_month": True})
    assert amounts() == ["300.00", "500.00", "300.00"]
    # A next month with its own amount keeps it.
    client.put(path, json={"month": "2027-01", "amount": "350"})
    client.put(path, json={"month": "2026-12", "amount": "450", "only_this_month": True})
    assert amounts() == ["300.00", "450.00", "350.00"]


def test_several_budgets_start_together_or_not_at_all(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    db.commit()

    def start(*names: str) -> int:
        budgets = [{"category_id": categories[name].id, "amount": "100"} for name in names]
        body = {"month": "2026-12", "budgets": budgets}
        return client.post("/api/budgets", json=body).status_code

    assert start("Dining", "Transfer") == 400
    assert client.get("/api/budgets").json()["available"] == "0.00"
    assert start("Dining", "Groceries") == 200
    assert client.get("/api/budgets").json()["available"] == "200.00"


def test_planned_bills_belong_to_a_category(client: TestClient, db: Session) -> None:
    insurance = seed_categories(db)["Insurance"]
    account = make_account(db)
    for month in (9, 10, 11, 12):
        make_transaction(
            db,
            account,
            "-120",
            date(2026, month, 5),
            merchant="Insurer",
            user_category_id=insurance.id,
        )
    refresh_recurring(db, date(2026, 12, 23))
    db.commit()
    [bill] = client.get("/api/budgets", params={"month": "2027-01"}).json()["bills"]
    assert (bill["category_id"], bill["merchant"]) == (insurance.id, "Insurer")
    assert (bill["date"], bill["amount"]) == ("2027-01-05", "-120.00")


def test_a_lasting_change_ends_an_earlier_one_month_change(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    db.commit()
    path = f"/api/budgets/{dining.id}"

    def save(month: str, amount: str | None, once: bool = False) -> None:
        body = {"month": month, "amount": amount, "only_this_month": once}
        assert client.put(path, json=body).status_code == 200

    def read(month: str) -> tuple[str | None, str | None]:
        rows = client.get("/api/budgets", params={"month": month}).json()["categories"]
        row = next(row for row in rows if row["category_id"] == dining.id)
        return row["budget"], row["next_budget"]

    save("2026-10", "300")
    save("2026-12", "500", once=True)
    assert read("2026-12") == ("500.00", "300.00")
    # A new amount from before it also applies again after it.
    save("2026-11", "350")
    assert (read("2026-12"), read("2027-01")[0]) == (("500.00", "350.00"), "350.00")
    # Stopping lasts, and so does a new amount.
    save("2026-12", None)
    assert (read("2026-12"), read("2027-02")[0]) == ((None, None), None)
    save("2026-12", "500", once=True)
    save("2026-12", "600")
    assert read("2026-12") == ("600.00", "600.00")
    # Taking the month's own amount away leaves nothing behind.
    save("2026-12", "500", once=True)
    client.delete(path, params={"month": "2026-12"})
    assert (read("2026-12"), read("2027-03")[0]) == (("350.00", "350.00"), "350.00")


def test_an_older_change_does_not_pass_a_newer_lasting_one(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    db.commit()
    path = f"/api/budgets/{dining.id}"
    for month, amount, once in [
        ("2026-09", "300", False),
        ("2026-11", "700", False),
        ("2026-12", "900", True),
        ("2026-10", "400", False),
    ]:
        client.put(path, json={"month": month, "amount": amount, "only_this_month": once})
    rows = client.get("/api/budgets", params={"month": "2027-01"}).json()["categories"]
    assert next(row for row in rows if row["category_id"] == dining.id)["budget"] == "700.00"
