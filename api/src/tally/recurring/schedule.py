"""Calendar math for repeating charges."""

import calendar
from collections import Counter
from collections.abc import Sequence
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from tally.clock import add_months
from tally.models.enums import Cadence

RECENT_CHARGES = 6


def on_day(month: date, day: int) -> date:
    """Return that day of the month, or the month's last day if it is shorter."""
    return month.replace(day=min(day, calendar.monthrange(month.year, month.month)[1]))


def advance(due: date, cadence: Cadence) -> date:
    match cadence:
        case Cadence.WEEKLY:
            return due + timedelta(days=7)
        case Cadence.MONTHLY:
            return on_day(add_months(due, 1), due.day)
        case Cadence.YEARLY:
            return on_day(add_months(due, 12), due.day)


def billing_day(dates: Sequence[date]) -> int:
    """The most common day of the month. Ties go to the later day, so 31, 28, 30 means the 31st."""
    counts = Counter(day.day for day in dates[-RECENT_CHARGES:])
    return max(counts, key=lambda day: (counts[day], day))


def next_charge_date(dates: Sequence[date], cadence: Cadence) -> date:
    """Predict the charge after the last of these sorted dates.

    Monthly charges aim for the usual billing day, so one weekend delay or a short month does not
    move every later prediction.
    """
    last = dates[-1]
    if cadence is not Cadence.MONTHLY:
        return advance(last, cadence)
    day = billing_day(dates)
    nearby = [on_day(add_months(last, offset), day) for offset in (-1, 0, 1)]
    intended = min(nearby, key=lambda due: abs((due - last).days))
    return on_day(add_months(intended, 1), day)


def monthly_cost(amount: Decimal, cadence: Cadence) -> Decimal:
    """What a charge comes to in an average month."""
    match cadence:
        case Cadence.WEEKLY:
            amount = amount * 52 / 12
        case Cadence.YEARLY:
            amount = amount / 12
    return amount.quantize(Decimal("0.01"), ROUND_HALF_UP)


def due_dates(next_date: date, cadence: Cadence, today: date, end: date) -> list[date]:
    """Every due date from today through `end`. An overdue charge is due today, once."""
    dates = []
    if next_date < today <= end:
        dates.append(today)
    due = next_date
    while due <= end:
        if due >= today:
            dates.append(due)
        due = advance(due, cadence)
    return dates
