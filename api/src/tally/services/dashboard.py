from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from sqlalchemy import Date, cast, func, select
from sqlalchemy.orm import Session

from tally.clock import add_months, month_start
from tally.models import Category, RecurringSeries
from tally.models.enums import Cadence, CategoryKind, SeriesStatus
from tally.recurring.schedule import due_dates, monthly_cost
from tally.recurring.service import found_dates
from tally.services.budgets import ZERO, BudgetMonth, BudgetStatus, CategoryBudget, read_month
from tally.services.net_worth import NetWorthPoint, added_worth, net_worth_history
from tally.services.reporting import reporting_lines
from tally.services.transactions import count_unreviewed

CENT = Decimal("0.01")
CASH_FLOW_MONTHS = 6
NET_WORTH_DAYS = 365
CLOSEST_BUDGETS = 4
MAX_CHANGES = 3
MIN_CATEGORY_INCREASE = Decimal(25)


@dataclass(frozen=True, slots=True)
class Line:
    """One reporting line: a transaction, or one part of a split."""

    transaction_id: int
    date: date
    category_id: int | None
    recurring_series_id: int | None
    amount: Decimal
    kind: CategoryKind


@dataclass(frozen=True, slots=True)
class DaySpending:
    """`budgeted` is the part in budgeted categories. `expected` is the pace by the day's end."""

    date: date
    amount: Decimal
    budgeted: Decimal | None
    expected: Decimal | None


@dataclass(frozen=True, slots=True)
class DueBill:
    """`date` is where the bill is shown. An overdue bill keeps its real date in `expected_on`."""

    series_id: int
    merchant: str
    expected_on: date
    date: date
    amount: Decimal
    overdue: bool


@dataclass(frozen=True, slots=True)
class PlannedBill:
    series_id: int
    category_id: int
    merchant: str
    date: date
    amount: Decimal


@dataclass(frozen=True, slots=True)
class CategoryAhead:
    category_id: int
    category: str
    spent: Decimal
    spent_last_month: Decimal
    difference: Decimal
    type: Literal["category_ahead"] = "category_ahead"


@dataclass(frozen=True, slots=True)
class PriceIncrease:
    series_id: int
    merchant: str
    old_amount: Decimal
    new_amount: Decimal
    date: date
    type: Literal["price_increase"] = "price_increase"


@dataclass(frozen=True, slots=True)
class ToReview:
    count: int
    type: Literal["to_review"] = "to_review"


@dataclass(frozen=True, slots=True)
class NewRecurring:
    series_id: int
    merchant: str
    amount: Decimal
    cadence: Cadence
    type: Literal["new_recurring"] = "new_recurring"


Change = CategoryAhead | PriceIncrease | NewRecurring | ToReview


@dataclass(frozen=True, slots=True)
class MonthFlow:
    month: date
    income: Decimal
    spending: Decimal
    net: Decimal


@dataclass(frozen=True, slots=True)
class Dashboard:
    month: date
    today: date
    is_current: bool
    net_spending: Decimal
    unbudgeted_spending: Decimal
    available: Decimal | None
    budgeted_spending: Decimal | None
    left_to_spend: Decimal | None
    left_after_bills: Decimal | None
    expected_pace: Decimal | None
    pace_difference: Decimal | None
    daily: list[DaySpending]
    bills_due: list[DueBill]
    changes: list[Change]
    closest_budgets: list[CategoryBudget]
    cash_flow: list[MonthFlow]
    net_worth: Decimal | None
    net_worth_history: list[NetWorthPoint]
    net_worth_added: Decimal


def month_end(month: date) -> date:
    return add_months(month, 1) - timedelta(days=1)


def expected_pace(
    available: Decimal, paid: dict[date, Decimal], due: dict[date, Decimal], today: date
) -> list[Decimal]:
    """How much should be spent by the end of each day of the month.

    Bills count in full from the day they are paid, or from their due date if that is still to
    come. Money not set aside for bills is spread evenly over the month.
    """
    all_paid = sum(paid.values(), ZERO)
    flexible = max(ZERO, available - all_paid - sum(due.values(), ZERO))
    last = month_end(today).day
    pace = []
    for number in range(1, last + 1):
        day = today.replace(day=number)
        bills = (
            sum((amount for on, amount in paid.items() if on <= day), ZERO)
            if day < today
            else all_paid
        )
        if day > today:
            bills += sum((amount for on, amount in due.items() if on <= day), ZERO)
        pace.append((bills + flexible * number / last).quantize(CENT, ROUND_HALF_UP))
    return pace


def load_lines(db: Session, start: date, end: date) -> Sequence[Line]:
    lines = reporting_lines()
    rows = db.execute(
        select(
            lines.c.transaction_id,
            lines.c.date,
            lines.c.category_id,
            lines.c.recurring_series_id,
            lines.c.amount,
            lines.c.kind,
        )
        .where(lines.c.date >= start, lines.c.date <= end)
        .order_by(lines.c.date, lines.c.transaction_id)
    )
    return [Line(*row) for row in rows]


def load_bills(db: Session) -> dict[int, RecurringSeries]:
    rows = db.scalars(
        select(RecurringSeries).where(
            RecurringSeries.status == SeriesStatus.ACTIVE, RecurringSeries.dismissed.is_(False)
        )
    )
    return {series.id: series for series in rows}


def daily_spending(
    lines: Sequence[Line], month: date, budget: BudgetMonth, pace: Sequence[Decimal]
) -> list[DaySpending]:
    """Net spending for every day of the month. Negative when more came back than went out."""
    ids = frozenset(row.category.id for row in budget.budgeted)
    totals: dict[date, Decimal] = defaultdict(Decimal)
    budgeted: dict[date, Decimal] = defaultdict(Decimal)
    for line in lines:
        if line.kind == CategoryKind.EXPENSE:
            totals[line.date] -= line.amount
            if line.category_id in ids:
                budgeted[line.date] -= line.amount
    days = [month + timedelta(days=offset) for offset in range(month_end(month).day)]
    return [
        DaySpending(
            date=day,
            amount=totals.get(day, ZERO),
            budgeted=budgeted.get(day, ZERO) if ids else None,
            expected=pace[index] if pace else None,
        )
        for index, day in enumerate(days)
    ]


def due_bills(bills: dict[int, RecurringSeries], today: date) -> list[DueBill]:
    due = []
    for series in bills.values():
        for day in due_dates(
            series.next_date, series.cadence, today, month_end(month_start(today))
        ):
            overdue = day == today and series.next_date < today
            due.append(
                DueBill(
                    series_id=series.id,
                    merchant=series.merchant,
                    date=day,
                    expected_on=series.next_date if overdue else day,
                    amount=series.expected_amount,
                    overdue=overdue,
                )
            )
    return sorted(due, key=lambda bill: (bill.date, bill.expected_on, bill.merchant))


def planned_bills(db: Session, month: date, today: date) -> list[PlannedBill]:
    """Bills still to come in a month, under the category of their latest charge."""
    if month < month_start(today):
        return []
    bills = load_bills(db)
    lines = reporting_lines()
    category_of = {
        series_id: category_id
        for series_id, category_id in db.execute(
            select(lines.c.recurring_series_id, lines.c.category_id)
            .where(lines.c.recurring_series_id.in_(bills), lines.c.kind == CategoryKind.EXPENSE)
            .order_by(lines.c.date, lines.c.transaction_id, lines.c.amount.desc())
        )
    }
    planned = [
        PlannedBill(series.id, category_id, series.merchant, day, series.expected_amount)
        for series in bills.values()
        if (category_id := category_of.get(series.id)) is not None
        for day in due_dates(series.next_date, series.cadence, today, month_end(month))
        if day >= month
    ]
    return sorted(planned, key=lambda bill: (bill.date, bill.merchant))


def budgeted_shares(
    db: Session, series_ids: Sequence[int], budgeted: frozenset[int]
) -> dict[int, Decimal]:
    """How much of each bill falls in budgeted categories, judging by its latest charge.

    This is 0 or 1 unless that charge is split.
    """
    lines = reporting_lines()
    rows = db.execute(
        select(
            lines.c.recurring_series_id, lines.c.transaction_id, lines.c.category_id, lines.c.amount
        )
        .where(lines.c.recurring_series_id.in_(series_ids))
        .order_by(lines.c.date, lines.c.transaction_id)
    ).all()
    latest = {row.recurring_series_id: row.transaction_id for row in rows}
    totals: dict[int, Decimal] = defaultdict(Decimal)
    counted: dict[int, Decimal] = defaultdict(Decimal)
    for row in rows:
        if row.transaction_id == latest[row.recurring_series_id]:
            totals[row.recurring_series_id] += row.amount
            if row.category_id in budgeted:
                counted[row.recurring_series_id] += row.amount
    return {series_id: counted[series_id] / total for series_id, total in totals.items()}


def budgeted_dues(db: Session, budget: BudgetMonth, due: Sequence[DueBill]) -> dict[date, Decimal]:
    """The money each day's bills will take from the budgets."""
    budgeted = frozenset(row.category.id for row in budget.budgeted)
    shares = budgeted_shares(db, [bill.series_id for bill in due], budgeted)
    totals: dict[date, Decimal] = defaultdict(Decimal)
    for bill in due:
        totals[bill.date] -= bill.amount * shares.get(bill.series_id, ZERO)
    return totals


def read_pace(
    budget: BudgetMonth,
    lines: Sequence[Line],
    bills: dict[int, RecurringSeries],
    still_due: dict[date, Decimal],
    today: date,
) -> list[Decimal]:
    """Like the rest of the budget figures, this counts only bills in budgeted categories."""
    budgeted = frozenset(row.category.id for row in budget.budgeted)
    paid: dict[date, Decimal] = defaultdict(Decimal)
    for line in lines:
        if line.recurring_series_id in bills and line.category_id in budgeted:
            paid[line.date] -= line.amount
    return expected_pace(budget.available, paid, still_due, today)


def categories_ahead(
    db: Session,
    lines: Sequence[Line],
    bills: dict[int, RecurringSeries],
    month: date,
    today: date,
) -> list[Change]:
    """Categories that outspent last month, or its same days if this month isn't over.

    Bills are left out of both months: rent arriving two days early is not news.
    """
    last_month = add_months(month, -1)
    end, last_end = month_end(month), month_end(last_month)
    if month == month_start(today):
        end, last_end = today, min(last_end, last_month + (today - month))
    whole_month = load_lines(db, last_month, month_end(last_month))
    if not whole_month:
        # Nothing is known about last month, so everything would look like an increase.
        return []
    earlier = [line for line in whole_month if line.date <= last_end]

    def totals(rows: Sequence[Line]) -> dict[int, Decimal]:
        spent: dict[int, Decimal] = defaultdict(Decimal)
        for line in rows:
            if line.kind != CategoryKind.EXPENSE or line.recurring_series_id in bills:
                continue
            if line.category_id is not None:
                spent[line.category_id] -= line.amount
        return spent

    now = totals([line for line in lines if line.date <= end])
    before = totals(earlier)
    names = {row.id: row.name for row in db.scalars(select(Category))}
    ahead = [
        CategoryAhead(id_, names[id_], spent, before.get(id_, ZERO), spent - before.get(id_, ZERO))
        for id_, spent in now.items()
        if spent - before.get(id_, ZERO) >= MIN_CATEGORY_INCREASE
    ]
    return [*sorted(ahead, key=lambda change: (-change.difference, change.category))]


def price_increases(bills: dict[int, RecurringSeries], month: date) -> list[Change]:
    found = [
        PriceIncrease(
            series.id,
            series.merchant,
            series.previous_amount,
            series.expected_amount,
            series.price_changed_on,
        )
        for series in bills.values()
        if series.previous_amount is not None
        and series.price_changed_on is not None
        and month_start(series.price_changed_on) == month
        and series.expected_amount < series.previous_amount
    ]
    return [
        *sorted(found, key=lambda change: (change.new_amount - change.old_amount, change.merchant))
    ]


def new_recurring(db: Session, bills: dict[int, RecurringSeries], month: date) -> list[Change]:
    """Charges that started to repeat this month, most expensive first."""
    new = [
        bills[id_]
        for id_, day in found_dates(db).items()
        if id_ in bills and month_start(day) == month
    ]
    new.sort(key=lambda row: (monthly_cost(row.expected_amount, row.cadence), row.merchant))
    return [NewRecurring(row.id, row.merchant, row.expected_amount, row.cadence) for row in new]


def what_changed(
    ahead: list[Change], prices: list[Change], new: list[Change], to_review: int
) -> list[Change]:
    """Show the biggest change of each type first. Items to review only fill a space left over."""
    review: list[Change] = [ToReview(to_review)] if to_review else []
    return [*ahead[:1], *prices[:1], *new[:1], *ahead[1:], *prices[1:], *new[1:], *review][
        :MAX_CHANGES
    ]


def closest_budgets(budget: BudgetMonth) -> list[CategoryBudget]:
    """Budgets with spending, ordered by the share used. Overspent empty budgets come first.

    Overspending carried into a new month counts even before anything is spent.
    """

    def share_used(row: CategoryBudget) -> Decimal:
        available = row.available or ZERO
        return row.net_spending / available if available > 0 else Decimal("Infinity")

    used = [
        row for row in budget.budgeted if row.net_spending > 0 or row.status is BudgetStatus.OVER
    ]
    return sorted(used, key=lambda row: (-share_used(row), row.category.name))[:CLOSEST_BUDGETS]


def cash_flow(db: Session, month: date) -> list[MonthFlow]:
    """Income and spending for the months ending with this one. Transfers count as neither."""
    lines = reporting_lines()
    first = add_months(month, 1 - CASH_FLOW_MONTHS)
    line_month = cast(func.date_trunc("month", lines.c.date), Date)
    rows = db.execute(
        select(line_month, lines.c.kind, func.sum(lines.c.amount))
        .where(lines.c.date >= first, lines.c.date <= month_end(month))
        .group_by(line_month, lines.c.kind)
    )
    totals = {(flow_month, kind): total for flow_month, kind, total in rows}
    flows = []
    for offset in range(CASH_FLOW_MONTHS):
        current = add_months(first, offset)
        income = totals.get((current, CategoryKind.INCOME), ZERO)
        spending = -totals.get((current, CategoryKind.EXPENSE), ZERO)
        flows.append(MonthFlow(current, income, spending, income - spending))
    return flows


def read_dashboard(db: Session, month: date, today: date) -> Dashboard:
    """Everything the dashboard shows. Pace and bills due exist only for the current month."""
    is_current = month == month_start(today)
    budget = read_month(db, month, today)
    has_budgets = bool(budget.budgeted)
    lines = load_lines(db, month, month_end(month))
    bills = load_bills(db)
    due = due_bills(bills, today) if is_current else []
    paces: list[Decimal] = []
    pace = left_after_bills = None
    if is_current and has_budgets:
        still_due = budgeted_dues(db, budget, due)
        paces = read_pace(budget, lines, bills, still_due, today)
        pace = paces[today.day - 1]
        left_after_bills = (budget.left - sum(still_due.values(), ZERO)).quantize(CENT)
    worth_start = today - timedelta(days=NET_WORTH_DAYS - 1)
    worth = net_worth_history(db, worth_start, today)
    return Dashboard(
        month=month,
        today=today,
        is_current=is_current,
        net_spending=budget.net_spending + budget.unbudgeted_spending,
        unbudgeted_spending=budget.unbudgeted_spending,
        available=budget.available if has_budgets else None,
        budgeted_spending=budget.net_spending if has_budgets else None,
        left_to_spend=budget.left if has_budgets else None,
        left_after_bills=left_after_bills,
        expected_pace=pace,
        pace_difference=pace - budget.net_spending if pace is not None else None,
        daily=daily_spending(lines, month, budget, paces),
        bills_due=due,
        changes=what_changed(
            categories_ahead(db, lines, bills, month, today),
            price_increases(bills, month),
            new_recurring(db, bills, month),
            count_unreviewed(db) if is_current else 0,
        ),
        closest_budgets=closest_budgets(budget),
        cash_flow=cash_flow(db, month),
        net_worth=worth[-1].amount if worth else None,
        net_worth_history=worth,
        net_worth_added=added_worth(db, worth_start, today),
    )
