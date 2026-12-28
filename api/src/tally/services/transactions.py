from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from enum import StrEnum
from typing import ClassVar

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import ColumnElement, and_, func, or_, select, tuple_, update
from sqlalchemy.orm import Session, contains_eager, selectinload

from tally.clock import utc_now
from tally.errors import NotFoundError, TallyError
from tally.models import Account, Transaction, TransactionSplit
from tally.models.enums import LIABILITY_TYPES, AccountType, CategoryKind, TransactionSource
from tally.recurring.service import make_due_again
from tally.schemas import Money, Name, Note, PatchModel
from tally.services.accounts import record_balance
from tally.services.categorize import categorize
from tally.services.category_admin import get_category
from tally.services.csv_file import DecimalSeparator, parse_amount
from tally.services.reporting import displayed_category_id, reporting_lines, visible
from tally.services.splits import set_splits


class CategorySource(StrEnum):
    MANUAL = "manual"
    RULE = "rule"
    PLAID = "plaid"
    NONE = "none"


class TransactionQuery(BaseModel):
    """Filters for the transaction list. Amounts are signed, so spending is below zero."""

    search: Note = Field(default="", description="Text, or an amount in either direction.")
    account_id: int | None = None
    category_id: int | None = None
    recurring_series_id: int | None = None
    uncategorized: bool = False
    date_from: date | None = None
    date_to: date | None = None
    reviewed: bool | None = None
    excluded: bool | None = None
    pending: bool | None = None
    amount_min: Money | None = None
    amount_max: Money | None = None
    either_direction: bool = Field(
        default=False, description="Compare amounts without their sign, so money in matches too."
    )
    cursor: str | None = None
    limit: int = Field(default=50, ge=1, le=200)


class TransactionEdit(PatchModel):
    nullable: ClassVar[frozenset[str]] = frozenset({"category_id", "counted_on"})

    category_id: int | None = Field(
        default=None, description="Null goes back to the automatic category."
    )
    notes: Note | None = None
    excluded: bool | None = None
    reviewed: bool | None = None
    auto_reviewed: bool = Field(
        default=False, description="With `reviewed`, for undoing a review of older history."
    )
    counted_on: date | None = Field(
        default=None, description="Count it on this date. Null goes back to the bank's date."
    )


class NewTransaction(BaseModel):
    """A transaction the user adds to an account that doesn't sync with a bank."""

    model_config = ConfigDict(extra="forbid")

    account_id: int
    amount: Money
    description: Name
    date: date
    category_id: int | None = None
    notes: Note = ""
    change_balance: bool = Field(
        default=True, description="Also move the account's balance by this amount."
    )


def displayed_category(transaction: Transaction) -> tuple[int | None, CategorySource]:
    """The Python twin of `reporting.displayed_category_id`, plus where the category came from."""
    if transaction.account.type != AccountType.LOAN:
        for category_id, source in (
            (transaction.user_category_id, CategorySource.MANUAL),
            (transaction.rule_category_id, CategorySource.RULE),
            (transaction.plaid_category_id, CategorySource.PLAID),
        ):
            if category_id is not None:
                return category_id, source
    return None, CategorySource.NONE


def encode_cursor(transaction: Transaction) -> str:
    return f"{transaction.effective_date.isoformat()}_{transaction.id}"


def decode_cursor(cursor: str) -> tuple[date, int]:
    day, _, transaction_id = cursor.partition("_")
    try:
        return date.fromisoformat(day), int(transaction_id)
    except ValueError as error:
        raise TallyError("That page of transactions is not valid. Start from the top.") from error


def has_category(category_id: int | None) -> ColumnElement[bool]:
    """Match the lines that reporting counts: the splits if there are any, else the whole row."""
    return or_(
        Transaction.splits.any(TransactionSplit.category_id.is_not_distinct_from(category_id)),
        and_(
            ~Transaction.splits.any(),
            displayed_category_id().is_not_distinct_from(category_id),
        ),
    )


def filter_conditions(query: TransactionQuery) -> list[ColumnElement[bool]]:
    conditions: list[ColumnElement[bool]] = []
    if query.search:
        columns = (Transaction.merchant, Transaction.description, Transaction.notes)
        found = [column.icontains(query.search, autoescape=True) for column in columns]
        try:
            amount = parse_amount(query.search, DecimalSeparator.POINT)
        except ValueError:
            pass  # Most searches are words.
        else:
            found.append(func.abs(Transaction.amount) == abs(amount))
        conditions.append(or_(*found))
    if query.account_id is not None:
        conditions.append(Transaction.account_id == query.account_id)
    if query.category_id is not None:
        conditions.append(has_category(query.category_id))
    if query.recurring_series_id is not None:
        conditions.append(Transaction.recurring_series_id == query.recurring_series_id)
    if query.uncategorized:
        # Loan rows have no category id, but they always count as transfers.
        conditions += [has_category(None), Account.type != AccountType.LOAN]
    if query.date_from is not None:
        conditions.append(Transaction.effective_date >= query.date_from)
    if query.date_to is not None:
        conditions.append(Transaction.effective_date <= query.date_to)
    if query.reviewed is not None:
        conditions.append(Transaction.reviewed_at.is_not(None) == query.reviewed)
    if query.excluded is not None:
        conditions.append(Transaction.excluded == query.excluded)
    if query.pending is not None:
        conditions.append(Transaction.pending == query.pending)
    amount_column: ColumnElement[Decimal] = (
        func.abs(Transaction.amount) if query.either_direction else Transaction.amount.expression
    )
    if query.amount_min is not None:
        conditions.append(amount_column >= query.amount_min)
    if query.amount_max is not None:
        conditions.append(amount_column <= query.amount_max)
    return conditions


def list_transactions(
    db: Session, query: TransactionQuery
) -> tuple[Sequence[Transaction], str | None]:
    """Return one page, newest first, and the cursor for the next page if there is one."""
    statement = visible().where(*filter_conditions(query))
    if query.cursor is not None:
        day, transaction_id = decode_cursor(query.cursor)
        statement = statement.where(
            tuple_(Transaction.effective_date, Transaction.id) < tuple_(day, transaction_id)
        )
    rows = db.scalars(
        statement.options(contains_eager(Transaction.account), selectinload(Transaction.splits))
        .order_by(Transaction.effective_date.desc(), Transaction.id.desc())
        .limit(query.limit + 1)
    ).all()
    page = rows[: query.limit]
    return page, encode_cursor(page[-1]) if len(rows) > query.limit else None


@dataclass(frozen=True, slots=True)
class Summary:
    count: int
    spending: Decimal
    income: Decimal


def summarize(db: Session, query: TransactionQuery) -> Summary:
    """Count every match, and add up the part of them that counts toward totals.

    A split only adds the parts in the category being filtered.
    """
    matches = visible().where(*filter_conditions(query)).with_only_columns(Transaction.id)
    lines = reporting_lines()
    total = func.sum(lines.c.amount)
    totals = select(
        func.coalesce(-total.filter(lines.c.kind == CategoryKind.EXPENSE), 0),
        func.coalesce(total.filter(lines.c.kind == CategoryKind.INCOME), 0),
    ).where(lines.c.transaction_id.in_(matches))
    if query.category_id is not None:
        totals = totals.where(lines.c.category_id == query.category_id)
    if query.uncategorized:
        totals = totals.where(lines.c.category_id.is_(None))
    count = db.scalar(select(func.count()).select_from(matches.subquery())) or 0
    spending, income = db.execute(totals).one()
    return Summary(count, spending, income)


def get_transaction(db: Session, transaction_id: int, *, for_edit: bool = False) -> Transaction:
    """Load a visible transaction. An edit locks it, so a sync cannot change its amount midway."""
    statement = (
        visible()
        .where(Transaction.id == transaction_id)
        .options(contains_eager(Transaction.account))
    )
    if for_edit:
        statement = statement.with_for_update(of=Transaction)
    transaction = db.scalar(statement)
    if transaction is None:
        raise NotFoundError("That transaction no longer exists.")
    return transaction


def reject_loan(transaction: Transaction) -> None:
    if transaction.account.type == AccountType.LOAN:
        raise TallyError(
            "Transactions on a loan account are always transfers, "
            "so they can't be recategorized or split."
        )


def update_transaction(db: Session, transaction_id: int, edit: TransactionEdit) -> Transaction:
    transaction = get_transaction(db, transaction_id, for_edit=True)
    if "category_id" in edit.model_fields_set:
        reject_loan(transaction)
        if edit.category_id is not None:
            get_category(db, edit.category_id)
        transaction.user_category_id = edit.category_id
    if edit.notes is not None:
        transaction.notes = edit.notes
    if edit.excluded is not None:
        transaction.excluded = edit.excluded
    if "counted_on" in edit.model_fields_set:
        same = edit.counted_on == transaction.bank_date
        transaction.counted_on = None if same else edit.counted_on
        transaction.set_effective_date()
    if edit.reviewed is not None:
        if not edit.reviewed:
            transaction.reviewed_at = None
        elif transaction.reviewed_at is None:
            transaction.reviewed_at = utc_now()
        transaction.auto_reviewed = edit.reviewed and edit.auto_reviewed
    db.flush()
    return transaction


def move_balance(db: Session, account: Account, amount: Decimal, today: date) -> None:
    """Debts are stored as the amount owed, so spending makes them larger."""
    change = -amount if account.type in LIABILITY_TYPES else amount
    record_balance(db, account, (account.current_balance or Decimal(0)) + change, today)


def get_own_account(db: Session, account_id: int) -> Account:
    account = db.get(Account, account_id, with_for_update=True)
    if account is None:
        raise NotFoundError("That account does not exist.")
    if account.plaid_item_id is not None:
        raise TallyError("This account gets its transactions from the bank.")
    return account


def add_transaction(db: Session, new: NewTransaction, today: date) -> Transaction:
    if new.amount == 0:
        raise TallyError("Enter an amount that isn't zero.")
    if new.date > today:
        raise TallyError("Choose today or an earlier date.")
    account = get_own_account(db, new.account_id)
    if new.category_id is not None and account.type != AccountType.LOAN:
        get_category(db, new.category_id)
    transaction = Transaction(
        account=account,
        account_id=account.id,
        source=TransactionSource.MANUAL,
        posted_date=new.date,
        effective_date=new.date,
        amount=new.amount,
        description=new.description,
        merchant=new.description,
        user_category_id=None if account.type == AccountType.LOAN else new.category_id,
        notes=new.notes,
        moved_balance=new.change_balance,
        reviewed_at=utc_now(),
    )
    categorize(db, [transaction])
    db.add(transaction)
    if new.change_balance:
        move_balance(db, account, new.amount, today)
    db.flush()
    return transaction


def delete_transaction(db: Session, transaction_id: int, today: date) -> None:
    """Delete a transaction the user added. If it moved the balance, move that back."""
    transaction = get_transaction(db, transaction_id, for_edit=True)
    if transaction.source != TransactionSource.MANUAL:
        raise TallyError(
            "Only transactions you added yourself can be deleted. You can exclude this one instead."
        )
    if transaction.moved_balance:
        account = get_own_account(db, transaction.account_id)
        move_balance(db, account, -transaction.amount, today)
    make_due_again(db, transaction)
    db.delete(transaction)
    db.flush()


def replace_splits(
    db: Session, transaction_id: int, splits: Sequence[TransactionSplit]
) -> Transaction:
    transaction = get_transaction(db, transaction_id, for_edit=True)
    reject_loan(transaction)
    for split in splits:
        if split.category_id is not None:
            get_category(db, split.category_id)
    set_splits(transaction, splits)
    db.flush()
    return transaction


def set_reviewed(db: Session, chosen: ColumnElement[bool], reviewed: bool) -> int:
    """Review the chosen transactions, or return them to the inbox. Return how many changed."""
    shown = visible().with_only_columns(Transaction.id, maintain_column_froms=True)
    changed = db.scalars(
        update(Transaction)
        .where(
            chosen,
            Transaction.id.in_(shown),
            Transaction.reviewed_at.is_not(None) != reviewed,
        )
        .values(reviewed_at=utc_now() if reviewed else None, auto_reviewed=False)
        .returning(Transaction.id)
        .execution_options(synchronize_session=False)
    )
    return len(changed.all())


def review_by_id(db: Session, transaction_ids: Sequence[int], reviewed: bool) -> int:
    return set_reviewed(db, Transaction.id.in_(transaction_ids), reviewed)


def review_before(db: Session, day: date, keep: Collection[int] = ()) -> int:
    """Review everything dated before this day, apart from the transactions to `keep`."""
    condition = and_(Transaction.effective_date < day, Transaction.id.not_in(keep))
    return set_reviewed(db, condition, True)


def count_unreviewed(db: Session) -> int:
    waiting = visible().where(Transaction.reviewed_at.is_(None)).subquery()
    return db.scalar(select(func.count()).select_from(waiting)) or 0
