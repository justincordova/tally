from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tally.clock import add_months
from tally.models import Account, BalanceSnapshot, Category, RecurringSeries, TransactionSplit
from tally.models.enums import Cadence, SeriesStatus
from tally.recurring.service import find_new
from tally.services.budgets import set_budget
from tally.services.dashboard import (
    CategoryAhead,
    Dashboard,
    NewRecurring,
    PriceIncrease,
    ToReview,
    expected_pace,
    read_dashboard,
)
from tally.services.default_categories import seed_categories

TODAY = date(2026, 12, 23)
NOV, DEC = date(2026, 11, 1), date(2026, 12, 1)
REVIEWED: dict[str, Any] = {"reviewed_at": "2026-12-01T00:00:00Z"}


@pytest.fixture
def account(db: Session) -> Account:
    return make_account(db)


@pytest.fixture
def categories(db: Session) -> dict[str, Category]:
    return seed_categories(db)


def make_series(db: Session, next_date: date, **values: Any) -> RecurringSeries:
    defaults: dict[str, Any] = {
        "merchant_key": "landlord",
        "merchant": "Landlord",
        "cadence": Cadence.MONTHLY,
        "expected_amount": Decimal(-1450),
        "last_date": date(2026, 11, 28),
        "confidence": 0.9,
    }
    series = RecurringSeries(next_date=next_date, **{**defaults, **values})
    db.add(series)
    db.flush()
    return series


def december(db: Session, today: date = TODAY) -> Dashboard:
    return read_dashboard(db, DEC, today)


def add_rent_example(
    db: Session, account: Account, categories: dict[str, Category]
) -> RecurringSeries:
    """The spec's example: $3,000 available, rent due on the 28th, $1,200 spent by the 23rd."""
    rent, dining = categories["Rent"], categories["Dining"]
    set_budget(db, rent.id, NOV, Decimal(1450))
    set_budget(db, dining.id, DEC, Decimal(1550))
    series = make_series(db, date(2026, 12, 28))
    make_transaction(
        db,
        account,
        "-1450",
        date(2026, 11, 28),
        user_category_id=rent.id,
        recurring_series_id=series.id,
    )
    make_transaction(db, account, "-1200", date(2026, 12, 20), user_category_id=dining.id)
    return series


def test_pace_before_rent_is_paid(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    add_rent_example(db, account, categories)
    result = december(db)
    assert result.available == Decimal(3000)
    assert (result.left_to_spend, result.left_after_bills) == (1800, 350)
    assert result.expected_pace == Decimal("1150.00")
    assert result.pace_difference == Decimal("-50.00")
    assert [(bill.date.day, bill.amount) for bill in result.bills_due] == [(28, Decimal(-1450))]


def test_pace_after_rent_is_paid(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    series = add_rent_example(db, account, categories)
    make_transaction(
        db,
        account,
        "-1450",
        date(2026, 12, 28),
        user_category_id=categories["Rent"].id,
        recurring_series_id=series.id,
    )
    series.next_date = date(2027, 1, 28)
    result = december(db, date(2026, 12, 28))
    # 1450 + 1550 * 28 / 31
    assert result.expected_pace == Decimal("2850.00")
    assert result.pace_difference == Decimal("200.00")
    assert result.bills_due == []


def test_bill_outside_the_budget_does_not_change_the_pace(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    add_rent_example(db, account, categories)
    set_budget(db, categories["Rent"].id, DEC, None)
    result = december(db)
    # 1550 * 23 / 31
    assert result.expected_pace == Decimal("1150.00")
    assert len(result.bills_due) == 1
    assert result.left_after_bills == result.left_to_spend


def test_split_bill_counts_only_its_budgeted_part(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    set_budget(db, categories["Rent"].id, DEC, Decimal(1000))
    series = make_series(db, date(2026, 12, 28), expected_amount=Decimal(-1000))
    row = make_transaction(db, account, "-1000", date(2026, 11, 28), recurring_series_id=series.id)
    row.splits = [
        TransactionSplit(category_id=categories["Rent"].id, amount=Decimal(-690)),
        TransactionSplit(category_id=categories["Home"].id, amount=Decimal(-310)),
    ]
    # (1000 - 690) * 23 / 31
    assert december(db).expected_pace == Decimal("230.00")
    assert december(db).left_after_bills == Decimal(310)


def test_pace_never_spreads_a_negative_amount() -> None:
    pace = expected_pace(Decimal(100), {DEC: Decimal(60)}, {TODAY: Decimal(90)}, TODAY)
    assert pace[TODAY.day - 1] == Decimal("60.00")
    assert expected_pace(Decimal(290), {}, {}, date(2028, 2, 29))[-1] == Decimal(290)


def test_expected_pace_steps_up_for_bills_and_ends_at_the_budget() -> None:
    paid = {date(2026, 12, 3): Decimal(1000)}
    due = {date(2026, 12, 28): Decimal(69)}
    pace = expected_pace(Decimal(1379), paid, due, TODAY)
    assert len(pace) == 31
    assert [pace[day - 1] for day in (1, 2, 3, 23, 27, 28, 31)] == [
        10,
        20,
        1030,
        1230,
        1270,
        1349,
        1379,
    ]


def test_past_month_has_no_pace_or_due_bills(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    add_rent_example(db, account, categories)
    result = read_dashboard(db, NOV, TODAY)
    assert (result.expected_pace, result.pace_difference, result.bills_due) == (None, None, [])
    assert result.left_to_spend == 0
    assert len(result.daily) == 30


def test_without_budgets_spending_is_still_shown(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    make_transaction(db, account, "-40", TODAY, user_category_id=categories["Dining"].id)
    make_transaction(db, account, "-2", TODAY)
    result = december(db)
    assert (result.left_to_spend, result.expected_pace, result.available) == (None, None, None)
    assert result.net_spending == result.unbudgeted_spending == Decimal(42)


def test_daily_spending_nets_refunds_and_adds_up_to_the_month(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    dining, transfer = categories["Dining"].id, categories["Transfer"].id
    make_transaction(db, account, "-50", date(2026, 12, 2), user_category_id=dining)
    make_transaction(db, account, "20", date(2026, 12, 2), user_category_id=dining)
    make_transaction(db, account, "20", date(2026, 12, 3), user_category_id=dining)
    make_transaction(db, account, "-900", date(2026, 12, 4), user_category_id=transfer)
    make_transaction(db, account, "-5", date(2026, 12, 31))
    result = december(db)
    daily = result.daily
    assert len(daily) == 31
    assert {day.date.day: day.amount for day in daily if day.amount} == {2: 30, 3: -20, 31: 5}
    assert sum(day.amount for day in daily) == result.net_spending


def test_daily_spending_separates_budgeted_categories(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    set_budget(db, categories["Dining"].id, DEC, Decimal(310))
    make_transaction(db, account, "-50", DEC, user_category_id=categories["Dining"].id)
    make_transaction(db, account, "-7", DEC, user_category_id=categories["Gas"].id)
    result = december(db)
    first = result.daily[0]
    assert (first.amount, first.budgeted, first.expected) == (57, 50, 10)
    assert result.daily[TODAY.day - 1].expected == result.expected_pace
    assert sum(day.budgeted or 0 for day in result.daily) == result.budgeted_spending


def test_overdue_and_repeating_bills_appear_on_each_date(db: Session) -> None:
    make_series(db, date(2026, 12, 21), cadence=Cadence.WEEKLY, merchant_key="a", merchant="Class")
    make_series(db, date(2026, 12, 24), dismissed=True, merchant_key="b")
    make_series(db, date(2026, 12, 24), status=SeriesStatus.ENDED, merchant_key="c")
    due = december(db).bills_due
    assert [(bill.date.day, bill.expected_on.day, bill.overdue) for bill in due] == [
        (23, 21, True),
        (28, 28, False),
    ]


def test_what_changed_compares_the_same_days_last_month(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    dining = categories["Dining"]
    for day, amount in (
        (date(2026, 11, 10), "-60"),
        (date(2026, 11, 28), "-500"),
        (date(2026, 12, 9), "-150"),
    ):
        make_transaction(db, account, amount, day, user_category_id=dining.id, **REVIEWED)
    make_transaction(db, account, "-1")
    series = make_series(
        db,
        date(2027, 1, 4),
        expected_amount=Decimal(-18),
        previous_amount=Decimal(-15),
        price_changed_on=date(2026, 12, 4),
    )
    assert december(db).changes == [
        CategoryAhead(dining.id, "Dining", Decimal(150), Decimal(60), Decimal(90)),
        PriceIncrease(series.id, "Landlord", Decimal(-15), Decimal(-18), date(2026, 12, 4)),
        ToReview(1),
    ]


def test_price_decreases_and_early_rent_are_not_news(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    series = make_series(
        db,
        date(2027, 1, 1),
        expected_amount=Decimal(-1400),
        previous_amount=Decimal(-1450),
        price_changed_on=DEC,
    )
    make_transaction(
        db,
        account,
        "-1400",
        DEC,
        user_category_id=categories["Rent"].id,
        recurring_series_id=series.id,
        **REVIEWED,
    )
    assert december(db).changes == []


def test_closest_budgets_put_overspent_empty_budgets_first(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    for name, amount, spent in (
        ("Dining", 100, "-95"),
        ("Coffee", 0, "-1"),
        ("Gas", 100, "-120"),
        ("Travel", 100, "0.01"),
    ):
        set_budget(db, categories[name].id, DEC, Decimal(amount))
        make_transaction(db, account, spent, user_category_id=categories[name].id)
    closest = december(db).closest_budgets
    assert [(row.category.name, row.status) for row in closest] == [
        ("Coffee", "over"),
        ("Gas", "over"),
        ("Dining", "close"),
    ]


def test_cash_flow_covers_six_months_without_transfers(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    make_transaction(db, account, "3000", NOV, user_category_id=categories["Paycheck"].id)
    make_transaction(db, account, "-1000", NOV)
    make_transaction(db, account, "-700", NOV, user_category_id=categories["Transfer"].id)
    make_transaction(db, account, "-9", date(2026, 6, 30))
    flows = december(db).cash_flow
    assert [flow.month.month for flow in flows] == [7, 8, 9, 10, 11, 12]
    november = [flows[4].income, flows[4].spending, flows[4].net]
    assert november == [Decimal(3000), Decimal(1000), Decimal(2000)]
    assert sum(flow.spending for flow in flows) == 1000


def test_dashboard_response_with_no_data(client: TestClient) -> None:
    body = client.get("/api/dashboard").json()
    assert (body["month"], body["today"], body["is_current"]) == ("2026-12", "2026-12-23", True)
    assert body["net_spending"] == "0.00"
    assert body["left_to_spend"] is None
    assert body["net_worth"] is None
    assert (body["changes"], body["bills_due"], body["net_worth_history"]) == ([], [], [])
    assert (len(body["daily"]), len(body["cash_flow"])) == (31, 6)


def test_dashboard_response_sends_money_as_text(client: TestClient, db: Session) -> None:
    account, categories = make_account(db), seed_categories(db)
    add_rent_example(db, account, categories)
    db.add(BalanceSnapshot(account_id=account.id, date=TODAY, balance=Decimal("10.5")))
    db.commit()
    body = client.get("/api/dashboard", params={"month": "2026-12"}).json()
    assert body["pace_difference"] == "-50.00"
    assert body["net_worth"] == "10.50"
    assert body["bills_due"][0]["amount"] == "-1450.00"
    assert body["closest_budgets"][0]["name"] == "Dining"
    assert body["changes"][-1] == {"type": "to_review", "count": 2}
    assert client.get("/api/dashboard", params={"month": "2026-1"}).status_code == 422


def test_a_bill_does_not_hide_other_spending_in_its_category(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    dining = categories["Dining"]
    make_transaction(db, account, "-1", NOV, **REVIEWED)
    series = make_series(db, date(2027, 1, 4), expected_amount=Decimal(-12))
    for amount, series_id in (("-12", series.id), ("-900", None)):
        make_transaction(
            db,
            account,
            amount,
            DEC,
            user_category_id=dining.id,
            recurring_series_id=series_id,
            **REVIEWED,
        )
    assert december(db).changes == [
        CategoryAhead(dining.id, "Dining", Decimal(900), Decimal(0), Decimal(900))
    ]


def test_a_short_month_is_compared_with_the_same_days(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    dining = categories["Dining"].id
    for day, amount in ((date(2026, 10, 31), "-500"), (date(2026, 11, 5), "-90")):
        make_transaction(db, account, amount, day, user_category_id=dining, **REVIEWED)
    [change] = read_dashboard(db, NOV, date(2026, 11, 30)).changes
    assert isinstance(change, CategoryAhead)
    assert (change.spent, change.spent_last_month) == (90, 0)
    # Once November is over, it is compared with all of October.
    assert read_dashboard(db, NOV, TODAY).changes == []


def test_overspending_carried_into_a_new_month_is_shown_at_once(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    for name in ("Dining", "Gas"):
        categories[name].rollover_from = NOV
        set_budget(db, categories[name].id, NOV, Decimal(100))
    make_transaction(db, account, "-250", NOV, user_category_id=categories["Dining"].id)
    [row] = december(db, DEC).closest_budgets
    assert (row.category.name, row.net_spending, row.left) == ("Dining", 0, -50)


def test_items_to_review_only_take_a_space_left_over(
    db: Session, account: Account, categories: dict[str, Category]
) -> None:
    names = ("Dining", "Gas", "Travel")
    make_transaction(db, account, "-1", NOV, **REVIEWED)
    for name, amount in zip(names, ("-90", "-80", "-70"), strict=True):
        make_transaction(db, account, amount, user_category_id=categories[name].id)
    changes = december(db).changes
    assert [change.category for change in changes if isinstance(change, CategoryAhead)] == [*names]


def add_monthly(
    db: Session, account: Account, first: date, count: int, series: RecurringSeries
) -> None:
    for offset in range(count):
        day = add_months(first.replace(day=1), offset).replace(day=first.day)
        make_transaction(db, account, "-9", day, recurring_series_id=series.id, **REVIEWED)


def test_a_charge_that_starts_to_repeat_is_news(db: Session, account: Account) -> None:
    make_transaction(db, account, "-1", date(2026, 6, 1), **REVIEWED)
    series = make_series(db, date(2027, 1, 15), merchant="Zine Club", expected_amount=Decimal(-9))
    add_monthly(db, account, date(2026, 10, 15), 3, series)
    [change] = december(db).changes
    assert change == NewRecurring(series.id, "Zine Club", Decimal(-9), Cadence.MONTHLY)
    assert read_dashboard(db, NOV, TODAY).changes == []
    assert find_new(db, TODAY) == {series.id}
    assert find_new(db, date(2027, 2, 1)) == set()
    series.dismissed = True
    db.flush()
    assert december(db).changes == []


def test_charges_already_repeating_when_history_begins_are_not_news(
    db: Session, account: Account
) -> None:
    series = make_series(db, date(2027, 1, 15))
    add_monthly(db, account, date(2026, 10, 15), 3, series)
    assert december(db).changes == []
    # Older history shows that it did start during it.
    make_transaction(db, account, "-1", date(2026, 6, 1), **REVIEWED)
    assert len(december(db).changes) == 1
