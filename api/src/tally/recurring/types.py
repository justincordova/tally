from dataclasses import dataclass
from datetime import date
from decimal import Decimal

from tally.models.enums import Cadence


@dataclass(frozen=True, slots=True)
class Charge:
    """One outgoing transaction. `amount` is negative, as everywhere in Tally."""

    id: int
    merchant: str
    date: date
    amount: Decimal


@dataclass(frozen=True, slots=True)
class PriceChange:
    date: date
    old_amount: Decimal
    new_amount: Decimal


@dataclass(frozen=True, slots=True)
class DetectedSeries:
    merchant_key: str
    merchant: str
    cadence: Cadence
    expected_amount: Decimal
    last_date: date
    next_date: date
    confidence: float
    active: bool
    price_changes: tuple[PriceChange, ...]
    charge_ids: tuple[int, ...]
