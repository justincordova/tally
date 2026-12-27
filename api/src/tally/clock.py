from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from tally.config import Settings

DEMO_TODAY = date(2026, 12, 23)


def utc_now() -> datetime:
    return datetime.now(UTC)


def local_date(moment: datetime, settings: Settings) -> date:
    return moment.astimezone(ZoneInfo(settings.timezone)).date()


def today(settings: Settings) -> date:
    """Return the date all financial logic treats as today. Demo data is pinned to one date."""
    if settings.is_demo:
        return DEMO_TODAY
    return local_date(utc_now(), settings)


def month_start(day: date) -> date:
    return day.replace(day=1)


def add_months(month: date, count: int) -> date:
    index = month.year * 12 + month.month - 1 + count
    return date(index // 12, index % 12 + 1, 1)
