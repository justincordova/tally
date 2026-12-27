from collections import defaultdict
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import distinct_on
from sqlalchemy.orm import Session

from tally.models import Account, BalanceSnapshot
from tally.models.enums import LIABILITY_TYPES


@dataclass(frozen=True, slots=True)
class NetWorthPoint:
    date: date
    amount: Decimal


def signed_balance(account: Account, balance: Decimal) -> Decimal:
    """Credit and loan balances are stored as the amount owed."""
    return -balance if account.type in LIABILITY_TYPES else balance


def net_worth_history(db: Session, start: date, end: date) -> list[NetWorthPoint]:
    """Net worth for each day in the range, beginning with the first recorded balance.

    Each day uses every open account's latest snapshot, so a missed sync does not cause a dip.
    """
    accounts = {
        account.id: account
        for account in db.scalars(
            select(Account).where(Account.hidden.is_(False), Account.currency == "USD")
        )
    }
    snapshots: dict[date, list[BalanceSnapshot]] = defaultdict(list)
    for snapshot in db.scalars(select(BalanceSnapshot).where(BalanceSnapshot.date <= end)):
        if snapshot.account_id in accounts:
            snapshots[snapshot.date].append(snapshot)
    if not snapshots:
        return []

    latest: dict[int, Decimal] = {}
    points = []
    day = min(snapshots)
    while day <= end:
        for snapshot in snapshots.get(day, []):
            latest[snapshot.account_id] = signed_balance(
                accounts[snapshot.account_id], snapshot.balance
            )
        if day >= start:
            total = sum(
                (balance for id_, balance in latest.items() if is_open(accounts[id_], day)),
                Decimal(0),
            )
            points.append(NetWorthPoint(day, total))
        day += timedelta(days=1)
    return points


def is_open(account: Account, day: date) -> bool:
    """A closed account leaves net worth on the day it closes."""
    return account.closed_at is None or day < account.closed_at


def added_worth(db: Session, start: date, end: date) -> Decimal:
    """How much of the change in net worth is only from accounts added after the history began."""
    rows = db.execute(
        select(Account, BalanceSnapshot.date, BalanceSnapshot.balance)
        .join(BalanceSnapshot, BalanceSnapshot.account_id == Account.id)
        .where(Account.hidden.is_(False), Account.currency == "USD", BalanceSnapshot.date <= end)
        .ext(distinct_on(Account.id))
        .order_by(Account.id, BalanceSnapshot.date)
    ).all()
    history_began = max(start, min((day for _, day, _ in rows), default=start))
    return sum(
        (
            signed_balance(account, balance)
            for account, day, balance in rows
            if day > history_began and is_open(account, end)
        ),
        Decimal(0),
    )
