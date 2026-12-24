from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from enum import StrEnum
from typing import ClassVar

from pydantic import BaseModel, Field
from sqlalchemy import ColumnElement, and_, func, or_, select, tuple_, update
from sqlalchemy.orm import Session, contains_eager, selectinload

from tally.clock import utc_now
from tally.errors import NotFoundError, TallyError
from tally.models import Account, Transaction, TransactionSplit
from tally.models.enums import AccountType, CategoryKind
from tally.schemas import Money, Note, PatchModel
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
    cursor: str | None = None
    limit: int = Field(default=50, ge=1, le=200)


class TransactionEdit(PatchModel):
    nullable: ClassVar[frozenset[str]] = frozenset({"category_id"})

    category_id: int | None = Field(
        default=None, description="Null goes back to the automatic category."
    )
    notes: Note | None = None
    excluded: bool | None = None
    reviewed: bool | None = None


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
    if query.amount_min is not None:
        conditions.append(Transaction.amount >= query.amount_min)
    if query.amount_max is not None:
        conditions.append(Transaction.amount <= query.amount_max)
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
    if edit.reviewed is False:
        transaction.reviewed_at = None
    elif edit.reviewed and transaction.reviewed_at is None:
        transaction.reviewed_at = utc_now()
    db.flush()
    return transaction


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
        .values(reviewed_at=utc_now() if reviewed else None)
        .returning(Transaction.id)
        .execution_options(synchronize_session=False)
    )
    return len(changed.all())


def review_by_id(db: Session, transaction_ids: Sequence[int], reviewed: bool) -> int:
    return set_reviewed(db, Transaction.id.in_(transaction_ids), reviewed)


def review_before(db: Session, day: date) -> int:
    """Review everything dated before this day."""
    return set_reviewed(db, Transaction.effective_date < day, True)


def count_unreviewed(db: Session) -> int:
    waiting = visible().where(Transaction.reviewed_at.is_(None)).subquery()
    return db.scalar(select(func.count()).select_from(waiting)) or 0
