from collections.abc import Sequence
from datetime import date

from tally.recurring.types import Charge, DetectedSeries


def detect_recurring(charges: Sequence[Charge], today: date) -> list[DetectedSeries]:
    """Find weekly, monthly, and yearly charges. Pure: no database and no clock."""
    raise NotImplementedError
