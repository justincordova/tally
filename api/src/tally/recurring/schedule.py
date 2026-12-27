"""Calendar math for repeating charges."""

import calendar
from collections import Counter
from collections.abc import Sequence
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from itertools import pairwise

from tally.clock import add_months
from tally.models.enums import Cadence

RECENT_CHARGES = 6
DAYS_BETWEEN = {Cadence.WEEKLY: 7, Cadence.BIWEEKLY: 14}
# Some plans renew every 28 days, which moves the date back a little each month.
SHORT_MONTH = 28
SHORT_MONTHS_NEEDED = 3
# Cadences that aim for one day of the month, and the months between their charges.
MONTHS_BETWEEN = {Cadence.MONTHLY: 1, Cadence.QUARTERLY: 3, Cadence.HALF_YEARLY: 6}


def on_day(month: date, day: int) -> date:
    """Return that day of the month, or the month's last day if it is shorter."""
    return month.replace(day=min(day, calendar.monthrange(month.year, month.month)[1]))


def advance(due: date, cadence: Cadence) -> date:
    match cadence:
        case Cadence.WEEKLY | Cadence.BIWEEKLY:
            return due + timedelta(days=DAYS_BETWEEN[cadence])
        case Cadence.YEARLY:
            return on_day(add_months(due, 12), due.day)
        case _:
            return on_day(add_months(due, MONTHS_BETWEEN[cadence]), due.day)


def step_back(day: date, cadence: Cadence) -> date:
    """About one period earlier."""
    if cadence in DAYS_BETWEEN:
        return day - timedelta(days=DAYS_BETWEEN[cadence])
    return on_day(add_months(day, -MONTHS_BETWEEN.get(cadence, 12)), day.day)


def billing_day(dates: Sequence[date]) -> int:
    """The most common day of the month. Ties go to the later day, so 31, 28, 30 means the 31st."""
    counts = Counter(day.day for day in dates[-RECENT_CHARGES:])
    return max(counts, key=lambda day: (counts[day], day))


def every_28_days(dates: Sequence[date]) -> bool:
    """Calendar months can't be this short several times in a row."""
    gaps = [
        (later - earlier).days for earlier, later in pairwise(dates[-SHORT_MONTHS_NEEDED - 1 :])
    ]
    return len(gaps) == SHORT_MONTHS_NEEDED and all(abs(gap - SHORT_MONTH) <= 1 for gap in gaps)


def next_charge_date(dates: Sequence[date], cadence: Cadence) -> date:
    """Predict the charge after the last of these sorted dates.

    Monthly, quarterly, and half-yearly charges aim for the usual billing day, so one weekend delay
    or a short month does not move every later prediction.
    """
    last = dates[-1]
    months = MONTHS_BETWEEN.get(cadence)
    if months is None:
        return advance(last, cadence)
    if cadence is Cadence.MONTHLY and every_28_days(dates):
        return last + timedelta(days=SHORT_MONTH)
    day = billing_day(dates)
    nearby = [on_day(add_months(last, offset), day) for offset in (-1, 0, 1)]
    intended = min(nearby, key=lambda due: abs((due - last).days))
    return on_day(add_months(intended, months), day)


def due_after(due: date, dates: Sequence[date], cadence: Cadence) -> date:
    """The due date after this one. A bill for the 31st returns to it after a shorter month."""
    following = advance(due, cadence)
    if cadence in MONTHS_BETWEEN and dates and due == on_day(due, 31):
        return on_day(following, max(due.day, billing_day(dates)))
    return following


def monthly_cost(amount: Decimal, cadence: Cadence) -> Decimal:
    """What a charge comes to in an average month."""
    match cadence:
        case Cadence.WEEKLY:
            amount = amount * 52 / 12
        case Cadence.BIWEEKLY:
            amount = amount * 26 / 12
        case Cadence.QUARTERLY:
            amount = amount / 3
        case Cadence.HALF_YEARLY:
            amount = amount / 6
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
