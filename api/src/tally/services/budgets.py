from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from enum import StrEnum

from sqlalchemy import Date, cast, delete, func, select
from sqlalchemy.orm import Session

from tally.clock import add_months
from tally.errors import NotFoundError, TallyError
from tally.models import Budget, Category
from tally.models.enums import CategoryKind
from tally.services.reporting import reporting_lines

ZERO = Decimal(0)
CLOSE_TO_LIMIT = Decimal("0.9")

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
    # Money out only, oldest first. Refunds lower net_spending but are not listed.
    purchases: Sequence[Decimal] = field(default=(), kw_only=True)
    budget: Decimal | None = None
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
    def purchases(self) -> list[Decimal]:
        return [amount for row in self.budgeted for amount in row.purchases]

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


def load_purchases(db: Session, month: date) -> dict[int, list[Decimal]]:
    lines = reporting_lines()
    rows = db.execute(
        select(lines.c.category_id, -lines.c.amount)
        .where(
            lines.c.kind == CategoryKind.EXPENSE,
            lines.c.category_id.is_not(None),
            lines.c.amount < 0,
            lines.c.date >= month,
            lines.c.date < add_months(month, 1),
        )
        .order_by(lines.c.date, lines.c.transaction_id)
    )
    by_category: dict[int, list[Decimal]] = {}
    for category_id, amount in rows:
        by_category.setdefault(category_id, []).append(amount)
    return by_category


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
    purchases: Sequence[Decimal],
    month: date,
) -> CategoryBudget:
    net_spending = spending.get((category.id, month), ZERO)
    budget = budget_in(budgets, month)
    set_this_month = bool(budgets) and budgets[-1].month == month
    if budget is None:
        return CategoryBudget(
            category, net_spending, purchases=purchases, set_this_month=set_this_month
        )
    carry = carry_into(category, budgets, spending, month)
    available = budget + carry
    return CategoryBudget(
        category,
        net_spending,
        purchases=purchases,
        budget=budget,
        set_this_month=set_this_month,
        carry=carry,
        available=available,
        left=available - net_spending,
        status=budget_status(available, net_spending),
    )


def read_month(db: Session, month: date) -> BudgetMonth:
    """Build one month from history. Always four queries, however long the history is."""
    categories = db.scalars(
        select(Category)
        .where(Category.kind == CategoryKind.EXPENSE)
        .order_by(Category.group, Category.name)
    ).all()
    budgets = load_budgets(db, month)
    carry_months = [first_carry_month(row, budgets.get(row.id, [])) for row in categories]
    start = min([month, *(first for first in carry_months if first is not None)])
    spending = load_spending(db, start, add_months(month, 1))
    purchases = load_purchases(db, month)

    rows = [
        category_budget(row, budgets.get(row.id, []), spending, purchases.get(row.id, []), month)
        for row in categories
    ]
    unbudgeted = sum((row.net_spending for row in rows if row.budget is None), ZERO)
    uncategorized = spending.get((None, month), ZERO)
    return BudgetMonth(month, rows, unbudgeted + uncategorized)


def set_budget(db: Session, category_id: int, month: date, amount: Decimal | None) -> None:
    """Apply an amount from this month until the next saved change. None stops the budget."""
    category = db.get(Category, category_id)
    if category is None:
        raise NotFoundError("That category no longer exists.")
    if category.kind != CategoryKind.EXPENSE:
        raise TallyError("Only expense categories can have a budget.")
    if amount is not None and amount < 0:
        raise TallyError("A budget cannot be negative.")
    budget = db.scalar(
        select(Budget).where(Budget.category_id == category_id, Budget.month == month)
    )
    if budget is None:
        budget = Budget(category_id=category_id, month=month)
        db.add(budget)
    budget.amount = amount
    db.flush()


def clear_budget(db: Session, category_id: int, month: date) -> None:
    """Remove this month's own amount, so the latest earlier one applies again."""
    db.execute(delete(Budget).where(Budget.category_id == category_id, Budget.month == month))
