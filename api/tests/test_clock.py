from datetime import UTC, datetime, tzinfo

import pytest

from tally import clock
from tally.config import AppMode, Settings


@pytest.mark.parametrize(
    ("timezone", "day"), [("America/New_York", 31), ("UTC", 1), ("Asia/Tokyo", 1)]
)
def test_today_follows_the_configured_timezone(
    monkeypatch: pytest.MonkeyPatch, timezone: str, day: int
) -> None:
    class FrozenDatetime(datetime):
        @classmethod
        def now(cls, tz: tzinfo | None = None) -> datetime:
            return datetime(2027, 1, 1, 3, 0, tzinfo=UTC).astimezone(tz)

    monkeypatch.setattr(clock, "datetime", FrozenDatetime)
    settings = Settings().model_copy(update={"app_mode": AppMode.SANDBOX, "timezone": timezone})
    assert clock.today(settings).day == day
