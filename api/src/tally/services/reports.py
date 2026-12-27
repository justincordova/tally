from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import Date, cast, func, select
from sqlalchemy.orm import Session

from tally.clock import add_months, month_start
from tally.errors import TallyError
from tally.models import Category
from tally.models.enums import CategoryKind
from tally.services.budgets import ZERO, finished_months, load_spending
from tally.services.reporting import reporting_lines

MAX_MONTHS = 24


@dataclass(frozen=True, slots=True)
class SpendingRow:
    """`average` covers finished months only, because the current one would pull it down."""

    category: Category | None
    amounts: list[Decimal]
    total: Decimal
    average: Decimal | None


@dataclass(frozen=True, slots=True)
class SpendingReport:
    months: list[date]
    rows: list[SpendingRow]
    spending: SpendingRow
    income: SpendingRow


def spending_report(db: Session, first: date, last: date, today: date) -> SpendingReport:
    """Net spending by category and month, largest first. Future months are left out."""
    last = min(last, month_start(today))
    months: list[date] = []
    while first <= last and len(months) <= MAX_MONTHS:
        months.append(first)
        first = add_months(first, 1)
    if len(months) > MAX_MONTHS:
        raise TallyError(f"Choose at most {MAX_MONTHS} months.")
    known = set(finished_months(db, month_start(today), MAX_MONTHS))
    finished = [index for index, month in enumerate(months) if month in known]

    def make_row(category: Category | None, totals: dict[date, Decimal]) -> SpendingRow:
        amounts = [totals.get(month, ZERO) for month in months]
        average = None
        if finished:
            average = sum((amounts[index] for index in finished), ZERO) / len(finished)
            average = average.quantize(Decimal("0.01"), ROUND_HALF_UP)
        return SpendingRow(category, amounts, sum(amounts, ZERO), average)

    spent: dict[int | None, dict[date, Decimal]] = defaultdict(dict)
    everything: dict[date, Decimal] = defaultdict(Decimal)
    received: dict[date, Decimal] = {}
    if months:
        end = add_months(months[-1], 1)
        for (category_id, month), total in load_spending(db, months[0], end).items():
            spent[category_id][month] = total
            everything[month] += total
        received = income_by_month(db, months[0], end)
    categories = {row.id: row for row in db.scalars(select(Category))}
    rows = [
        make_row(categories[id_] if id_ is not None else None, totals)
        for id_, totals in spent.items()
    ]
    rows.sort(key=lambda row: (-row.total, row.category.name if row.category else ""))
    return SpendingReport(months, rows, make_row(None, everything), make_row(None, received))


def income_by_month(db: Session, start: date, end: date) -> dict[date, Decimal]:
    """Income from `start` up to, but not including, `end`."""
    lines = reporting_lines()
    month = cast(func.date_trunc("month", lines.c.date), Date)
    rows = db.execute(
        select(month, func.sum(lines.c.amount))
        .where(lines.c.kind == CategoryKind.INCOME, lines.c.date >= start, lines.c.date < end)
        .group_by(month)
    )
    return {received_in: total for received_in, total in rows}
