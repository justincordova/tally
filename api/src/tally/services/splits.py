from collections.abc import Sequence
from decimal import Decimal

from tally.errors import TallyError
from tally.models import Transaction, TransactionSplit


def set_splits(transaction: Transaction, splits: Sequence[TransactionSplit]) -> None:
    """Replace a transaction's splits. An empty list removes them."""
    if splits:
        if len(splits) < 2:
            raise TallyError("A split needs at least two parts.")
        if any(split.amount * transaction.amount <= 0 for split in splits):
            raise TallyError(
                "Every part must be more than zero and match the original's direction."
            )
        total = sum((split.amount for split in splits), Decimal(0))
        if total != transaction.amount:
            raise TallyError(f"The parts add up to {total}, not {transaction.amount}.")
    transaction.splits = list(splits)


# A tip or a currency rate can move an amount a little. More than this deserves another look.
NOTABLE_CHANGE = Decimal(5)
NOTABLE_CHANGE_RATE = Decimal("0.25")


def change_amount(transaction: Transaction, amount: Decimal) -> None:
    """Apply a new amount from the bank while keeping splits exact.

    The largest split absorbs the difference and the transaction returns to review. If that would
    make the split zero or flip its sign, the splits are dropped instead. Without splits, only a
    large change returns the transaction to review.
    """
    difference = amount - transaction.amount
    if abs(difference) > max(NOTABLE_CHANGE, abs(transaction.amount) * NOTABLE_CHANGE_RATE):
        transaction.reviewed_at = None
    transaction.amount = amount
    if difference == 0 or not transaction.splits:
        return
    largest = max(transaction.splits, key=lambda split: abs(split.amount))
    adjusted = largest.amount + difference
    if adjusted * largest.amount > 0:
        largest.amount = adjusted
    else:
        transaction.splits = []
    transaction.reviewed_at = None
