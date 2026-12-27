"""Find both halves of a transfer between the user's own accounts."""

from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session, contains_eager

from tally.models import Account, Category, PlaidCategoryMap, Transaction
from tally.models.enums import AccountType, CategoryKind
from tally.services.categorize import CARD_PAYMENT
from tally.services.reporting import visible
from tally.services.transactions import displayed_category

WINDOW = timedelta(days=3)
OWN_ACCOUNTS = "TRANSFER_OUT_ACCOUNT_TRANSFER"


@dataclass(frozen=True, slots=True)
class TransferPair:
    money_out: Transaction
    money_in: Transaction
    category_id: int


def is_transfer(transaction: Transaction, categories: Mapping[int, Category]) -> bool:
    category_id, _ = displayed_category(transaction)
    return category_id is not None and categories[category_id].kind == CategoryKind.TRANSFER


def find_pairs(db: Session, categories: Mapping[int, Category]) -> list[TransferPair]:
    """Equal and opposite amounts in two accounts within a few days, newest first.

    At least one half must still be in the inbox, and at least one must still count as spending or
    income. Reviewing both halves is how the user says that they don't belong together.
    """
    waiting = select(Transaction.id).where(Transaction.reviewed_at.is_(None))
    amounts = visible().where(Transaction.id.in_(waiting)).with_only_columns(Transaction.amount)
    opposite = db.scalars(amounts).all()
    rows = db.scalars(
        visible()
        .where(
            Transaction.amount.in_({*opposite, *(-amount for amount in opposite)}),
            Transaction.excluded.is_(False),
            ~Transaction.splits.any(),
            Account.type != AccountType.LOAN,
        )
        .options(contains_eager(Transaction.account))
        .order_by(Transaction.effective_date.desc(), Transaction.id.desc())
    ).all()
    received: dict[tuple[Decimal, str], list[Transaction]] = defaultdict(list)
    for row in rows:
        if row.amount > 0:
            received[row.amount, row.account.currency].append(row)
    mapping = select(PlaidCategoryMap.plaid_category, PlaidCategoryMap.category_id)
    mapped = dict(db.execute(mapping).all())
    pairs = []
    for sent in rows:
        candidates = received.get((-sent.amount, sent.account.currency), [])
        near = [
            row
            for row in candidates
            if row.account_id != sent.account_id and abs(row.bank_date - sent.bank_date) <= WINDOW
        ]
        if sent.amount > 0 or not near:
            continue
        match = min(near, key=lambda row: abs(row.bank_date - sent.bank_date))
        candidates.remove(match)
        halves = (sent, match)
        known = [row for row in halves if is_transfer(row, categories)]
        if len(known) == 2 or all(row.reviewed_at for row in halves):
            continue
        to_card = match.account.type == AccountType.CREDIT
        category_id = (
            displayed_category(known[0])[0]
            if known
            else mapped.get(CARD_PAYMENT if to_card else OWN_ACCOUNTS)
        )
        if category_id is not None and categories[category_id].kind == CategoryKind.TRANSFER:
            pairs.append(TransferPair(sent, match, category_id))
    return pairs
