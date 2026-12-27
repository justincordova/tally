"""Bring each bank up to date. A sync saves everything for a bank in one transaction, or nothing."""

import logging
import time
from collections.abc import Container, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date

from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.clock import today, utc_now
from tally.config import Settings
from tally.db import user_session
from tally.errors import TallyError
from tally.models import Account, PlaidItem, SyncRun, Transaction, TransactionSplit
from tally.models.enums import ItemStatus, RunKind, TransactionSource
from tally.plaid.client import (
    LOGIN_REQUIRED,
    MUTATED_DURING_PAGINATION,
    BankAccount,
    BankTransaction,
    PlaidClient,
    PlaidError,
    get_client,
)
from tally.plaid.items import read_access_token
from tally.recurring.service import refresh_recurring
from tally.services import runs
from tally.services.accounts import record_balance, review_history
from tally.services.categorize import categorize
from tally.services.locks import sync_lock
from tally.services.splits import change_amount
from tally.services.users import for_each_user

logger = logging.getLogger(__name__)

MAX_FETCH_ATTEMPTS = 4


@dataclass(slots=True)
class Update:
    """The net result of every page since a cursor: the last word on each transaction."""

    cursor: str | None
    history_complete: bool = False
    accounts: dict[str, BankAccount] = field(default_factory=dict)
    changed: dict[str, BankTransaction] = field(default_factory=dict)
    removed: set[str] = field(default_factory=set)


@dataclass(slots=True)
class Counts:
    added: int = 0
    modified: int = 0
    removed: int = 0


def fetch_pages(client: PlaidClient, access_token: str, cursor: str | None) -> Update:
    update = Update(cursor)
    has_more = True
    while has_more:
        page = client.sync_page(access_token, update.cursor)
        update.accounts.update({account.id: account for account in page.accounts})
        for transaction in (*page.added, *page.modified):
            update.changed[transaction.id] = transaction
            update.removed.discard(transaction.id)
        for transaction_id in page.removed:
            update.changed.pop(transaction_id, None)
            update.removed.add(transaction_id)
        update.cursor = page.next_cursor
        update.history_complete = page.history_complete
        has_more = page.has_more
    return update


def fetch_update(client: PlaidClient, access_token: str, cursor: str | None) -> Update:
    """Fetch every page, starting over if the bank's data changes partway through."""
    for _ in range(MAX_FETCH_ATTEMPTS - 1):
        try:
            return fetch_pages(client, access_token, cursor)
        except PlaidError as error:
            if error.code != MUTATED_DURING_PAGINATION:
                raise
            logger.info("The bank's data changed while it was being read. Starting over.")
    return fetch_pages(client, access_token, cursor)


def save_accounts(
    db: Session, item: PlaidItem, bank_accounts: Iterable[BankAccount], day: date
) -> dict[str, Account]:
    """Save accounts and balances. Return all of the bank's accounts by provider ID."""
    known = db.scalars(select(Account).where(Account.plaid_item_id == item.id))
    accounts = {account.provider_account_id or "": account for account in known}
    for bank in bank_accounts:
        account = accounts.get(bank.id)
        if account is None:
            account = Account(plaid_item_id=item.id, provider_account_id=bank.id, name=bank.name)
            db.add(account)
            accounts[bank.id] = account
        account.mask = bank.mask
        account.type = bank.type
        account.subtype = bank.subtype
        account.currency = bank.currency
        if bank.balance is not None:
            record_balance(db, account, bank.balance, day)
    db.flush()
    return accounts


def close_unshared(accounts: Mapping[str, Account], shared: Container[str], day: date) -> None:
    """Close accounts the bank no longer lists, so an old balance leaves net worth."""
    for provider_id, account in accounts.items():
        account.closed_at = None if provider_id in shared else account.closed_at or day


def hide(transaction: Transaction) -> None:
    transaction.removed_at = transaction.removed_at or utc_now()


def carry_over(pending: Transaction, posted: Transaction) -> None:
    """Copy the user's edits from a pending transaction to its posted version, then hide it."""
    bank_amount = posted.amount
    posted.user_category_id = pending.user_category_id
    posted.notes = pending.notes
    posted.excluded = pending.excluded
    posted.reviewed_at = pending.reviewed_at
    posted.auto_reviewed = pending.auto_reviewed
    posted.recurring_series_id = pending.recurring_series_id
    posted.counted_on = pending.counted_on
    posted.set_effective_date()
    posted.splits = [
        TransactionSplit(category_id=split.category_id, amount=split.amount, note=split.note)
        for split in pending.splits
    ]
    # The copied splits add up to the pending amount, so start there and apply the difference.
    posted.amount = pending.amount
    change_amount(posted, bank_amount)
    hide(pending)


def write_original(transaction: Transaction, bank: BankTransaction) -> None:
    transaction.pending_transaction_id = bank.pending_id
    transaction.posted_date = bank.posted_date
    transaction.authorized_date = bank.authorized_date
    transaction.set_effective_date()
    transaction.description = bank.description
    transaction.merchant = bank.merchant
    transaction.plaid_category = bank.category
    transaction.pending = bank.pending


def load_transactions(db: Session, update: Update) -> dict[str, Transaction]:
    """Load and lock every row this update touches, including pending rows to carry over.

    Saving splits takes the same lock, so amounts and splits always change together. Reading after
    the lock is granted picks up any edit that was being saved.
    """
    ids = set(update.changed) | update.removed
    ids |= {bank.pending_id for bank in update.changed.values() if bank.pending_id}
    rows = db.scalars(
        select(Transaction)
        .where(Transaction.provider_transaction_id.in_(ids))
        .order_by(Transaction.id)
        .with_for_update(of=Transaction)
        .execution_options(populate_existing=True)
    )
    return {row.provider_transaction_id or "": row for row in rows}


def hide_replaced(db: Session, transactions: Mapping[str, Transaction]) -> None:
    """Keep pending rows hidden once a posted version exists, even if Plaid sends them again."""
    pending_ids = [key for key, transaction in transactions.items() if transaction.pending]
    replaced = db.scalars(
        select(Transaction.pending_transaction_id).where(
            Transaction.pending_transaction_id.in_(pending_ids),
            Transaction.removed_at.is_(None),
        )
    )
    for pending_id in replaced:
        if pending_id is not None:
            hide(transactions[pending_id])


def save_transactions(db: Session, update: Update, accounts: Mapping[str, Account]) -> Counts:
    transactions = load_transactions(db, update)
    counts = Counts()
    # Pending rows go first, so a posted row can find its pending version in the same update.
    for bank in sorted(update.changed.values(), key=lambda bank: not bank.pending):
        transaction = transactions.get(bank.id)
        if transaction is None:
            account = accounts.get(bank.account_id)
            if account is None:
                raise TallyError("Plaid sent a transaction for an account it did not list.")
            transaction = Transaction(
                account_id=account.id,
                source=TransactionSource.PLAID,
                provider_transaction_id=bank.id,
                amount=bank.amount,
            )
            write_original(transaction, bank)
            pending = transactions.get(bank.pending_id) if bank.pending_id else None
            if pending is not None:
                carry_over(pending, transaction)
            else:
                review_history(transaction, account)
            db.add(transaction)
            transactions[bank.id] = transaction
            counts.added += 1
        else:
            write_original(transaction, bank)
            # Banks often send a transaction again without any change.
            changed = db.is_modified(transaction) or transaction.amount != bank.amount
            changed = changed or transaction.removed_at is not None
            change_amount(transaction, bank.amount)
            transaction.removed_at = None
            counts.modified += changed
    for transaction_id in update.removed:
        transaction = transactions.get(transaction_id)
        if transaction is not None and transaction.removed_at is None:
            hide(transaction)
            counts.removed += 1
    db.flush()
    hide_replaced(db, transactions)
    categorize(db, [transactions[transaction_id] for transaction_id in update.changed])
    return counts


def save_update(
    db: Session, item: PlaidItem, update: Update, shared: Container[str], day: date
) -> Counts:
    """Save one update. `shared` holds the IDs of every account the bank lists now."""
    accounts = save_accounts(db, item, update.accounts.values(), day)
    close_unshared(accounts, shared, day)
    counts = save_transactions(db, update, accounts)
    db.flush()
    refresh_recurring(db, day)
    item.cursor = update.cursor
    item.history_complete = item.history_complete or update.history_complete
    item.status = ItemStatus.ACTIVE
    item.last_synced_at = utc_now()
    return counts


def describe_failure(error: Exception, item_id: int) -> str:
    """Log a failure and return a message that is safe to store and show."""
    if isinstance(error, TallyError):
        logger.warning("Sync of bank %d failed: %s", item_id, error)
        return str(error)
    logger.error("Sync of bank %d failed", item_id, exc_info=error)
    return "Something went wrong during the sync. The server log has details."


def sync_item(client: PlaidClient, settings: Settings, user_id: int, item_id: int) -> SyncRun:
    """Sync one bank and commit the result. The caller holds the sync lock."""
    started = time.perf_counter()
    logger.info("Sync of bank %d started", item_id)
    with user_session(user_id) as db:
        item = db.get_one(PlaidItem, item_id)
        run = runs.start_run(db, RunKind.PLAID, item_id)
        db.commit()
        try:
            access_token = read_access_token(item, settings)
            update = fetch_update(client, access_token, item.cursor)
            # A sync page lists only accounts with activity, so balances come from here.
            shared = {account.id: account for account in client.get_accounts(access_token)}
            update.accounts |= shared
            counts = save_update(db, item, update, shared, today(settings))
            runs.finish_run(run, counts.added, counts.modified, counts.removed)
            db.commit()
            logger.info(
                "Sync of bank %d finished in %.1f s: %d added, %d modified, %d removed",
                item_id,
                time.perf_counter() - started,
                counts.added,
                counts.modified,
                counts.removed,
            )
        except Exception as error:
            db.rollback()
            needs_login = isinstance(error, PlaidError) and error.code == LOGIN_REQUIRED
            # Another failure does not mean the login was repaired.
            if needs_login:
                item.status = ItemStatus.LOGIN_REQUIRED
            elif item.status != ItemStatus.LOGIN_REQUIRED:
                item.status = ItemStatus.ERROR
            runs.fail_run(run, describe_failure(error, item_id))
            db.commit()
            # The rollback cleared the run's values, and callers read them after this session.
            db.refresh(run)
        return run


def sync_items(
    client: PlaidClient,
    settings: Settings,
    user_id: int,
    item_ids: Sequence[int] | None = None,
) -> list[SyncRun]:
    """Sync the given banks of one user, or all of them. Each one commits on its own."""
    query = select(PlaidItem.id).where(PlaidItem.removed_at.is_(None)).order_by(PlaidItem.id)
    if item_ids is not None:
        query = query.where(PlaidItem.id.in_(item_ids))
    with sync_lock(user_id):
        with user_session(user_id) as db:
            linked = db.scalars(query).all()
        return [sync_item(client, settings, user_id, item_id) for item_id in linked]


def sync_due_items(settings: Settings) -> None:
    def sync_user(user_id: int) -> None:
        with user_session(user_id) as db:
            due = runs.due_item_ids(db, utc_now())
        if due:
            sync_items(get_client(), settings, user_id, due)

    for_each_user("Bank sync", sync_user)
