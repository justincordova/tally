from collections.abc import Mapping
from datetime import date
from typing import Annotated, Self

from fastapi import APIRouter, Query, Response
from pydantic import BaseModel, ConfigDict, Field, model_validator
from sqlalchemy.orm import Session

from tally.clock import today
from tally.db import DbSession
from tally.models import Category, Transaction, TransactionSplit
from tally.models.enums import AccountType, CategoryKind, TransactionSource
from tally.recurring.service import refresh_unless_syncing
from tally.routes.deps import AppSettings
from tally.schemas import Money, Note
from tally.services import export, transactions, transfers
from tally.services.category_admin import list_categories
from tally.services.transactions import (
    CategorySource,
    NewTransaction,
    TransactionEdit,
    TransactionQuery,
)

router = APIRouter(prefix="/transactions", tags=["transactions"])


class CategoryRef(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    icon: str
    kind: CategoryKind

    @classmethod
    def find(cls, category_id: int | None, categories: Mapping[int, Category]) -> Self | None:
        return None if category_id is None else cls.model_validate(categories[category_id])


class SplitOut(BaseModel):
    id: int
    category: CategoryRef | None
    amount: Money
    note: str


class TransactionOut(BaseModel):
    id: int
    account_id: int
    account_name: str
    currency: str
    effective_date: date
    posted_date: date
    bank_date: date = Field(description="When it happened, according to the bank or file.")
    counted_on: date | None = Field(description="The user's own date for it, if they set one.")
    source: TransactionSource
    amount: Money
    merchant: str | None
    description: str = Field(description="The original text from the bank or CSV file.")
    pending: bool
    category: CategoryRef | None
    category_source: CategorySource
    on_loan: bool = Field(description="Always a transfer; cannot be recategorized or split.")
    splits: list[SplitOut]
    notes: str
    excluded: bool
    reviewed: bool
    auto_reviewed: bool
    recurring_series_id: int | None


class TransactionPage(BaseModel):
    items: list[TransactionOut]
    next_cursor: str | None


class SummaryOut(BaseModel):
    """`count` is every match. Transfers and excluded transactions add nothing to the amounts."""

    model_config = ConfigDict(from_attributes=True)

    count: int
    spending: Money
    income: Money


class SplitIn(BaseModel):
    category_id: int | None = None
    amount: Money
    note: Note = ""


class SplitsRequest(BaseModel):
    splits: list[SplitIn] = Field(max_length=50)


class ReviewRequest(BaseModel):
    """Choose transactions by `ids`, or every one dated earlier than `before`."""

    ids: list[int] | None = Field(default=None, min_length=1, max_length=5000)
    before: date | None = None
    reviewed: bool = Field(default=True, description="False returns `ids` to the inbox.")

    @model_validator(mode="after")
    def check_choice(self) -> Self:
        if (self.ids is None) == (self.before is None):
            raise ValueError("Choose either transactions or a date.")
        if self.before is not None and not self.reviewed:
            raise ValueError("Only chosen transactions can go back to the inbox, not a date range.")
        return self


class ReviewResult(BaseModel):
    reviewed: int = Field(description="How many changed, in either direction.")
    remaining: int


class TransferPairOut(BaseModel):
    money_out: TransactionOut
    money_in: TransactionOut
    category: CategoryRef = Field(description="The transfer category that fits both halves.")


class ReviewCount(BaseModel):
    count: int


def to_out(transaction: Transaction, categories: Mapping[int, Category]) -> TransactionOut:
    category_id, source = transactions.displayed_category(transaction)
    return TransactionOut(
        id=transaction.id,
        account_id=transaction.account_id,
        account_name=transaction.account.name,
        currency=transaction.account.currency,
        effective_date=transaction.effective_date,
        posted_date=transaction.posted_date,
        bank_date=transaction.bank_date,
        counted_on=transaction.counted_on,
        source=transaction.source,
        amount=transaction.amount,
        merchant=transaction.merchant,
        description=transaction.description,
        pending=transaction.pending,
        category=CategoryRef.find(category_id, categories),
        category_source=source,
        on_loan=transaction.account.type == AccountType.LOAN,
        splits=[
            SplitOut(
                id=split.id,
                category=CategoryRef.find(split.category_id, categories),
                amount=split.amount,
                note=split.note,
            )
            for split in transaction.splits
        ],
        notes=transaction.notes,
        excluded=transaction.excluded,
        reviewed=transaction.reviewed_at is not None,
        auto_reviewed=transaction.auto_reviewed,
        recurring_series_id=transaction.recurring_series_id,
    )


def categories_by_id(db: Session) -> dict[int, Category]:
    return {category.id: category for category in list_categories(db)}


@router.get("")
def list_transactions(
    query: Annotated[TransactionQuery, Query()], db: DbSession
) -> TransactionPage:
    rows, next_cursor = transactions.list_transactions(db, query)
    categories = categories_by_id(db)
    return TransactionPage(items=[to_out(row, categories) for row in rows], next_cursor=next_cursor)


@router.get("/summary")
def summarize_transactions(
    query: Annotated[TransactionQuery, Query()], db: DbSession
) -> SummaryOut:
    return SummaryOut.model_validate(transactions.summarize(db, query))


@router.get("/export", response_class=Response, responses={200: {"content": {"text/csv": {}}}})
def export_transactions(query: Annotated[TransactionQuery, Query()], db: DbSession) -> Response:
    """Every match as a CSV file. Paging is ignored."""
    contents = "".join(export.export_rows(db, query, categories_by_id(db)))
    return Response(contents, media_type="text/csv; charset=utf-8")


@router.get("/transfer-pairs")
def list_transfer_pairs(db: DbSession) -> list[TransferPairOut]:
    """Pairs that look like one transfer between the user's own accounts."""
    categories = categories_by_id(db)
    return [
        TransferPairOut(
            money_out=to_out(pair.money_out, categories),
            money_in=to_out(pair.money_in, categories),
            category=CategoryRef.model_validate(categories[pair.category_id]),
        )
        for pair in transfers.find_pairs(db, categories)
    ]


@router.post("", status_code=201)
def add_transaction(body: NewTransaction, db: DbSession, settings: AppSettings) -> TransactionOut:
    transaction = transactions.add_transaction(db, body, today(settings))
    db.commit()
    refresh_unless_syncing(db, today(settings))
    return to_out(transaction, categories_by_id(db))


@router.get("/review-count")
def read_review_count(db: DbSession) -> ReviewCount:
    return ReviewCount(count=transactions.count_unreviewed(db))


@router.post("/review")
def review_transactions(body: ReviewRequest, db: DbSession) -> ReviewResult:
    if body.before is not None:
        # Reviewing both halves means they aren't a transfer, which nobody has decided here.
        pairs = transfers.find_pairs(db, categories_by_id(db))
        keep = [half.id for pair in pairs for half in (pair.money_out, pair.money_in)]
        changed = transactions.review_before(db, body.before, keep)
    else:
        changed = transactions.review_by_id(db, body.ids or [], body.reviewed)
    db.commit()
    return ReviewResult(reviewed=changed, remaining=transactions.count_unreviewed(db))


@router.get("/{transaction_id}")
def read_transaction(transaction_id: int, db: DbSession) -> TransactionOut:
    return to_out(transactions.get_transaction(db, transaction_id), categories_by_id(db))


@router.patch("/{transaction_id}")
def update_transaction(
    transaction_id: int, body: TransactionEdit, db: DbSession, settings: AppSettings
) -> TransactionOut:
    transaction = transactions.update_transaction(db, transaction_id, body)
    db.commit()
    if body.model_fields_set & {"excluded", "category_id"}:
        refresh_unless_syncing(db, today(settings))
    return to_out(transaction, categories_by_id(db))


@router.delete("/{transaction_id}", status_code=204)
def delete_transaction(transaction_id: int, db: DbSession, settings: AppSettings) -> None:
    """Delete a transaction the user added by hand."""
    transactions.delete_transaction(db, transaction_id, today(settings))
    db.commit()
    refresh_unless_syncing(db, today(settings))


@router.put("/{transaction_id}/splits")
def replace_splits(
    transaction_id: int, body: SplitsRequest, db: DbSession, settings: AppSettings
) -> TransactionOut:
    splits = [
        TransactionSplit(category_id=split.category_id, amount=split.amount, note=split.note)
        for split in body.splits
    ]
    transaction = transactions.replace_splits(db, transaction_id, splits)
    db.commit()
    refresh_unless_syncing(db, today(settings))
    return to_out(transaction, categories_by_id(db))
