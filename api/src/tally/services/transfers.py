"""Find both halves of a transfer between the user's own accounts."""

from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal

from sqlalchemy import or_, select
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


def is_decided(transaction: Transaction) -> bool:
    """Whether the user reviewed it. History that arrived reviewed was never looked at."""
    return transaction.reviewed_at is not None and not transaction.auto_reviewed


def find_pairs(db: Session, categories: Mapping[int, Category]) -> list[TransferPair]:
    """Equal and opposite amounts in two accounts within a few days, newest first.

    At least one half must still be undecided, and at least one must still count as spending or
    income. Reviewing both halves is how the user says that they don't belong together.
    """
    waiting = select(Transaction.id).where(
        or_(Transaction.reviewed_at.is_(None), Transaction.auto_reviewed)
    )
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
    near = [
        (sent, match)
        for sent in rows
        if sent.amount < 0
        for match in received.get((-sent.amount, sent.account.currency), [])
        if match.account_id != sent.account_id and abs(match.bank_date - sent.bank_date) <= WINDOW
    ]
    # The closest dates choose first, so a transfer every day doesn't pair up with its neighbor.
    near.sort(key=lambda pair: abs(pair[0].bank_date - pair[1].bank_date))
    mapping = select(PlaidCategoryMap.plaid_category, PlaidCategoryMap.category_id)
    mapped = dict(db.execute(mapping).all())
    pairs = []
    taken: set[int] = set()
    for sent, match in near:
        if sent.id in taken or match.id in taken:
            continue
        taken |= {sent.id, match.id}
        halves = (sent, match)
        known = [row for row in halves if is_transfer(row, categories)]
        if len(known) == 2 or all(is_decided(row) for row in halves):
            continue
        to_card = match.account.type == AccountType.CREDIT
        category_id = (
            displayed_category(known[0])[0]
            if known
            else mapped.get(CARD_PAYMENT if to_card else OWN_ACCOUNTS)
        )
        if category_id is not None and categories[category_id].kind == CategoryKind.TRANSFER:
            pairs.append(TransferPair(sent, match, category_id))
    return sorted(
        pairs, key=lambda pair: (pair.money_out.effective_date, pair.money_out.id), reverse=True
    )
