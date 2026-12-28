from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from enum import StrEnum

from sqlalchemy import Date, cast, delete, func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from tally.clock import add_months, month_start
from tally.errors import NotFoundError, TallyError
from tally.models import Budget, Category
from tally.models.enums import CategoryKind
from tally.ownership import owner_of
from tally.services.reporting import reporting_lines

ZERO = Decimal(0)
CLOSE_TO_LIMIT = Decimal("0.9")
AVERAGE_MONTHS = 3
# Used instead when most recent months are empty, so a trip or a yearly bill is spread out.
LONG_AVERAGE_MONTHS = 12

# Net spending by category and month. None is uncategorized spending.
Spending = Mapping[tuple[int | None, date], Decimal]


class BudgetStatus(StrEnum):
    ON_TRACK = "on_track"
    CLOSE = "close"
    OVER = "over"


@dataclass(frozen=True, slots=True)
class CategoryBudget:
    """One category's month. The budget fields are None when it has no budget that month."""

    category: Category
    net_spending: Decimal
    # The usual finished month before this one. None without any earlier spending.
    recent_average: Decimal | None = None
    budget: Decimal | None = None
    # What applies next month, which differs after a change for this month only.
    next_budget: Decimal | None = None
    # True if this month has its own saved amount, instead of an earlier month's.
    set_this_month: bool = False
    carry: Decimal | None = None
    available: Decimal | None = None
    left: Decimal | None = None
    status: BudgetStatus | None = None


@dataclass(frozen=True, slots=True)
class BudgetMonth:
    """Totals cover budgeted categories only, except `unbudgeted_spending`."""

    month: date
    categories: list[CategoryBudget]
    unbudgeted_spending: Decimal

    @property
    def budgeted(self) -> list[CategoryBudget]:
        return [row for row in self.categories if row.budget is not None]

    @property
    def available(self) -> Decimal:
        return sum((row.available or ZERO for row in self.budgeted), ZERO)

    @property
    def net_spending(self) -> Decimal:
        return sum((row.net_spending for row in self.budgeted), ZERO)

    @property
    def left(self) -> Decimal:
        return self.available - self.net_spending


def budget_in(budgets: Sequence[Budget], month: date) -> Decimal | None:
    """The amount that applies in a month: the latest row at or before it. Rows are sorted."""
    current = None
    for row in budgets:
        if row.month > month:
            break
        current = row.amount
    return current


def first_carry_month(category: Category, budgets: Sequence[Budget]) -> date | None:
    first_budgeted = next((row.month for row in budgets if row.amount is not None), None)
    if category.rollover_from is None or first_budgeted is None:
        return None
    return max(category.rollover_from, first_budgeted)


def carry_into(
    category: Category, budgets: Sequence[Budget], spending: Spending, month: date
) -> Decimal:
    """Add up what each earlier month left over or overspent. Months without a budget reset it."""
    carry = ZERO
    current = first_carry_month(category, budgets)
    while current is not None and current < month:
        amount = budget_in(budgets, current)
        if amount is None:
            carry = ZERO
        else:
            carry += amount - spending.get((category.id, current), ZERO)
        current = add_months(current, 1)
    return carry


def finished_months(db: Session, end: date, count: int = LONG_AVERAGE_MONTHS) -> list[date]:
    """Up to `count` months before `end`, beginning with the user's first transaction."""
    first = db.scalar(select(func.min(reporting_lines().c.date)))
    months = [add_months(end, -back) for back in range(count, 0, -1)]
    return [month for month in months if first and month >= month_start(first)]


def usual_month(totals: Mapping[date, Decimal], months: Sequence[date]) -> Decimal | None:
    """Average the last three of these months, or all of them if it doesn't happen most months."""
    counted = months[-AVERAGE_MONTHS:]
    if 2 * sum(month in totals for month in counted) <= len(counted):
        counted = months
    if not any(month in totals for month in counted):
        return None
    total = sum((totals.get(month, ZERO) for month in counted), ZERO)
    return (total / len(counted)).quantize(Decimal("0.01"), ROUND_HALF_UP)


def budget_status(available: Decimal, net_spending: Decimal) -> BudgetStatus:
    if net_spending > available:
        return BudgetStatus.OVER
    if net_spending > 0 and net_spending >= available * CLOSE_TO_LIMIT:
        return BudgetStatus.CLOSE
    return BudgetStatus.ON_TRACK


def load_spending(db: Session, start: date, end: date) -> Spending:
    """Net spending from `start` up to, but not including, `end`."""
    lines = reporting_lines()
    month = cast(func.date_trunc("month", lines.c.date), Date)
    rows = db.execute(
        select(lines.c.category_id, month, -func.sum(lines.c.amount))
        .where(lines.c.kind == CategoryKind.EXPENSE, lines.c.date >= start, lines.c.date < end)
        .group_by(lines.c.category_id, month)
    )
    return {(category_id, spent_in): total for category_id, spent_in, total in rows}


def load_budgets(db: Session, month: date) -> dict[int, list[Budget]]:
    by_category: dict[int, list[Budget]] = {}
    rows = db.scalars(select(Budget).where(Budget.month <= month).order_by(Budget.month))
    for row in rows:
        by_category.setdefault(row.category_id, []).append(row)
    return by_category


def category_budget(
    category: Category,
    budgets: Sequence[Budget],
    spending: Spending,
    month: date,
    average: Decimal | None,
) -> CategoryBudget:
    net_spending = spending.get((category.id, month), ZERO)
    budget = budget_in(budgets, month)
    next_budget = budget_in(budgets, add_months(month, 1))
    set_this_month = any(row.month == month for row in budgets)
    if budget is None:
        return CategoryBudget(
            category,
            net_spending,
            average,
            next_budget=next_budget,
            set_this_month=set_this_month,
        )
    carry = carry_into(category, budgets, spending, month)
    available = budget + carry
    return CategoryBudget(
        category,
        net_spending,
        average,
        budget=budget,
        next_budget=next_budget,
        set_this_month=set_this_month,
        carry=carry,
        available=available,
        left=available - net_spending,
        status=budget_status(available, net_spending),
    )


def read_month(db: Session, month: date, today: date) -> BudgetMonth:
    """Build one month from history. Always four queries, however long the history is."""
    # The current month isn't over, so it says nothing about a usual one.
    average_end = min(month, month_start(today))
    categories = db.scalars(
        select(Category)
        .where(Category.kind == CategoryKind.EXPENSE)
        .order_by(Category.group, Category.name)
    ).all()
    budgets = load_budgets(db, add_months(month, 1))
    carry_months = [first_carry_month(row, budgets.get(row.id, [])) for row in categories]
    start = min(
        [
            add_months(average_end, -LONG_AVERAGE_MONTHS),
            *(first for first in carry_months if first is not None),
        ]
    )
    spending = load_spending(db, start, add_months(month, 1))
    by_category: dict[int | None, dict[date, Decimal]] = defaultdict(dict)
    for (category_id, spent_in), total in spending.items():
        by_category[category_id][spent_in] = total
    finished = finished_months(db, average_end)

    rows = [
        category_budget(
            row,
            budgets.get(row.id, []),
            spending,
            month,
            usual_month(by_category[row.id], finished),
        )
        for row in categories
    ]
    unbudgeted = sum((row.net_spending for row in rows if row.budget is None), ZERO)
    uncategorized = spending.get((None, month), ZERO)
    return BudgetMonth(month, rows, unbudgeted + uncategorized)


def load_income(db: Session, start: date, end: date) -> dict[date, Decimal]:
    """Income by month from `start` up to, but not including, `end`."""
    lines = reporting_lines()
    month = cast(func.date_trunc("month", lines.c.date), Date)
    rows = db.execute(
        select(month, func.sum(lines.c.amount))
        .where(lines.c.kind == CategoryKind.INCOME, lines.c.date >= start, lines.c.date < end)
        .group_by(month)
    )
    return {received_in: total for received_in, total in rows}


def average_income(db: Session, month: date, today: date) -> Decimal | None:
    """What a usual month brings in, worked out like usual spending."""
    end = min(month, month_start(today))
    received = load_income(db, add_months(end, -LONG_AVERAGE_MONTHS), end)
    return usual_month(received, finished_months(db, end))


def read_budget(db: Session, category_id: int, month: date) -> Decimal | None:
    return budget_in(load_budgets(db, month).get(category_id, []), month)


def save_budget(
    db: Session, category_id: int, month: date, amount: Decimal | None, *, restores: bool = False
) -> None:
    category = db.get(Category, category_id)
    if category is None:
        raise NotFoundError("That category no longer exists.")
    if category.kind != CategoryKind.EXPENSE:
        raise TallyError("Only expense categories can have a budget.")
    if amount is not None and amount < 0:
        raise TallyError("A budget cannot be negative.")
    db.execute(
        insert(Budget)
        .values(
            user_id=owner_of(db),
            category_id=category_id,
            month=month,
            amount=amount,
            restores=restores,
        )
        .on_conflict_do_update(
            index_elements=[Budget.category_id, Budget.month],
            set_={"amount": amount, "restores": restores},
        )
    )


def update_restored(
    db: Session, category_id: int, month: date, old: Decimal | None, amount: Decimal | None
) -> None:
    """After a lasting change, make the end of a later one-month change return to the new amount.

    `old` is what applied before. Another amount means a change in between replaced it.
    """
    later = db.scalars(
        select(Budget)
        .where(Budget.category_id == category_id, Budget.month > month)
        .order_by(Budget.month)
    ).all()
    following = add_months(month, 1)
    if later and later[0].restores and later[0].month == following:
        db.delete(later[0])
        db.flush()
        return
    for index, row in enumerate(later):
        if index and row.month != add_months(later[index - 1].month, 1):
            return
        if row.restores:
            if row.amount == old:
                row.amount = amount
                db.flush()
            return


def set_budget(db: Session, category_id: int, month: date, amount: Decimal | None) -> None:
    """Apply an amount from this month until the next saved change. None stops the budget."""
    old = read_budget(db, category_id, month)
    save_budget(db, category_id, month, amount)
    update_restored(db, category_id, month, old, amount)


def set_budget_once(db: Session, category_id: int, month: date, amount: Decimal | None) -> None:
    """Apply an amount to this month only. The next month goes on as it was."""
    following = add_months(month, 1)
    rows = load_budgets(db, following).get(category_id, [])
    save_budget(db, category_id, month, amount)
    if not rows or rows[-1].month != following:
        save_budget(db, category_id, following, budget_in(rows, following), restores=True)


def clear_budget(db: Session, category_id: int, month: date) -> None:
    """Remove this month's own amount, so the latest earlier one applies again."""
    if db.get(Category, category_id) is None:
        raise NotFoundError("That category no longer exists.")
    old = read_budget(db, category_id, month)
    db.execute(delete(Budget).where(Budget.category_id == category_id, Budget.month == month))
    update_restored(db, category_id, month, old, read_budget(db, category_id, month))
