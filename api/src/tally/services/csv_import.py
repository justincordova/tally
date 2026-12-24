"""Import CSV files into an account. The file is sent again for each step, and never stored."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from enum import StrEnum

from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.errors import ConflictError, NotFoundError, TallyError
from tally.models import Account, Transaction
from tally.models.enums import RunKind, TransactionSource
from tally.recurring.service import refresh_recurring
from tally.services import runs
from tally.services.categorize import categorize
from tally.services.csv_file import (
    CsvMapping,
    DateFormat,
    ParsedRow,
    Preview,
    RowError,
    RowStatus,
    decode,
    parse_file,
    read_table,
)
from tally.services.csv_suggest import SuggestedMapping, guess_table, suggest_mapping
from tally.services.locks import sync_lock

DUPLICATE_WINDOW = timedelta(days=3)
SAMPLE_SIZE = 5
UNEXPECTED_ERROR = "Something went wrong. Nothing was imported."


class Decision(StrEnum):
    IMPORT = "import"
    SKIP = "skip"


@dataclass(frozen=True, slots=True)
class Inspection:
    headers: list[str]
    sample_rows: list[list[str]]
    row_count: int
    date_formats: list[DateFormat]
    saved_mapping: CsvMapping | None
    suggested_mapping: SuggestedMapping


@dataclass(frozen=True, slots=True)
class ImportResult:
    imported: int
    duplicates: int
    skipped: int


def get_csv_account(db: Session, account_id: int) -> Account:
    account = db.get(Account, account_id)
    if account is None:
        raise NotFoundError("That account does not exist.")
    if account.plaid_item_id is not None:
        raise TallyError("This account syncs with a bank. Import CSV files into a CSV account.")
    return account


def load_mapping(account: Account) -> CsvMapping | None:
    try:
        return CsvMapping.model_validate(account.csv_mapping) if account.csv_mapping else None
    except ValidationError:
        return None


def inspect_file(db: Session, account_id: int, data: bytes) -> Inspection:
    """Describe the file. The saved mapping is returned only if this file has its columns."""
    account = get_csv_account(db, account_id)
    text = decode(data)
    saved = load_mapping(account)
    table = None
    if saved:
        try:
            table = read_table(text, saved.columns)
        except TallyError:
            saved = None
    table = table or guess_table(text)
    suggestion, formats = suggest_mapping(table, account.type)
    return Inspection(
        headers=table.headers,
        sample_rows=[row for _, row in table.rows[:SAMPLE_SIZE]],
        row_count=len(table.rows),
        date_formats=formats,
        saved_mapping=saved,
        suggested_mapping=suggestion,
    )


def mark_duplicates(db: Session, account: Account, rows: Sequence[ParsedRow]) -> None:
    """Exact matches first. Only the remaining rows are compared by amount and date."""
    imported = set(
        db.scalars(
            select(Transaction.csv_fingerprint).where(
                Transaction.account_id == account.id, Transaction.csv_fingerprint.is_not(None)
            )
        )
    )
    existing: dict[Decimal, list[Transaction]] = {}
    for transaction in db.scalars(
        select(Transaction)
        .where(Transaction.account_id == account.id, Transaction.removed_at.is_(None))
        .order_by(Transaction.posted_date, Transaction.id)
    ):
        existing.setdefault(transaction.amount, []).append(transaction)
    for row in rows:
        if row.fingerprint in imported:
            row.status = RowStatus.DUPLICATE
            continue
        row.matches = [
            transaction
            for transaction in existing.get(row.amount, [])
            if abs(transaction.posted_date - row.date) <= DUPLICATE_WINDOW
        ]
        if row.matches:
            row.status = RowStatus.POSSIBLE_DUPLICATE


def preview_file(db: Session, account_id: int, data: bytes, mapping: CsvMapping) -> Preview:
    account = get_csv_account(db, account_id)
    preview = parse_file(data, mapping)
    mark_duplicates(db, account, preview.rows)
    return preview


def choose_rows(
    rows: Sequence[ParsedRow], decisions: Mapping[str, Decision]
) -> tuple[list[ParsedRow], int]:
    """Return the rows to save and how many the user skipped."""
    if decisions.keys() - {row.fingerprint for row in rows}:
        raise TallyError("The choices do not match this file. Preview it again.")
    remaining = [row for row in rows if row.status is not RowStatus.DUPLICATE]
    undecided = [
        str(row.row)
        for row in remaining
        if row.status is RowStatus.POSSIBLE_DUPLICATE and row.fingerprint not in decisions
    ]
    if undecided:
        listed = ", ".join(undecided[:10]) + (", …" if len(undecided) > 10 else "")
        raise ConflictError(f"Choose whether to import these possible duplicates: row {listed}.")
    chosen = [row for row in remaining if decisions.get(row.fingerprint) is not Decision.SKIP]
    return chosen, len(remaining) - len(chosen)


def describe_errors(errors: Sequence[RowError]) -> str:
    listed = " ".join(str(error) for error in errors[:5])
    more = f" And {len(errors) - 5} more." if len(errors) > 5 else ""
    return f"Nothing was imported. {listed}{more}"


def save_rows(
    db: Session,
    account_id: int,
    data: bytes,
    mapping: CsvMapping,
    decisions: Mapping[str, Decision],
    today: date,
) -> ImportResult:
    preview = preview_file(db, account_id, data, mapping)
    if preview.errors:
        raise TallyError(describe_errors(preview.errors))
    chosen, skipped = choose_rows(preview.rows, decisions)
    transactions = [
        Transaction(
            account_id=account_id,
            source=TransactionSource.CSV,
            posted_date=row.date,
            effective_date=row.date,
            amount=row.amount,
            description=row.description,
            merchant=row.merchant,
            csv_fingerprint=row.fingerprint,
        )
        for row in chosen
    ]
    categorize(db, transactions)
    db.add_all(transactions)
    get_csv_account(db, account_id).csv_mapping = mapping.model_dump(mode="json")
    db.flush()
    refresh_recurring(db, today)
    duplicates = sum(row.status is RowStatus.DUPLICATE for row in preview.rows)
    return ImportResult(imported=len(chosen), duplicates=duplicates, skipped=skipped)


def import_file(
    db: Session,
    account_id: int,
    data: bytes,
    mapping: CsvMapping,
    decisions: Mapping[str, Decision],
    today: date,
) -> ImportResult:
    """Save every chosen row or none. Commits here, so the lock covers the whole import."""
    with sync_lock():
        run = runs.start_run(db, RunKind.CSV)
        db.commit()
        try:
            result = save_rows(db, account_id, data, mapping, decisions, today)
            runs.finish_run(run, added=result.imported)
            db.commit()
        except Exception as error:
            db.rollback()
            runs.fail_run(run, str(error) if isinstance(error, TallyError) else UNEXPECTED_ERROR)
            db.commit()
            raise
    return result
