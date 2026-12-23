"""Read bank CSV files. Nothing is kept between requests: the file is sent again for each step."""

import csv
import hashlib
import io
import json
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from enum import StrEnum
from itertools import islice
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.errors import ConflictError, NotFoundError, TallyError
from tally.models import Account, Transaction
from tally.models.enums import AccountType, RunKind, TransactionSource
from tally.recurring.service import refresh_recurring
from tally.services import runs
from tally.services.categorize import categorize
from tally.services.locks import sync_lock

MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_COLUMNS = 200
MAX_ROWS = 10_000
DELIMITERS = (",", ";", "\t", "|")
DUPLICATE_WINDOW = timedelta(days=3)
EARLIEST_YEAR = 1970
SAMPLE_SIZE = 5
DETECTION_ROWS = 50
UNEXPECTED_ERROR = "Something went wrong. Nothing was imported."


class DateFormat(StrEnum):
    ISO = "YYYY-MM-DD"
    ISO_TIME = "YYYY-MM-DD HH:MM:SS"
    ISO_SLASH = "YYYY/MM/DD"
    COMPACT = "YYYYMMDD"
    MONTH_FIRST = "MM/DD/YYYY"
    MONTH_FIRST_SHORT = "MM/DD/YY"
    MONTH_FIRST_DASH = "MM-DD-YYYY"
    DAY_FIRST = "DD/MM/YYYY"
    DAY_FIRST_SHORT = "DD/MM/YY"
    DAY_FIRST_DASH = "DD-MM-YYYY"
    DAY_FIRST_DOT = "DD.MM.YYYY"
    MONTH_NAME = "MMM DD, YYYY"
    DAY_MONTH_NAME = "DD MMM YYYY"


STRPTIME = {
    DateFormat.ISO: "%Y-%m-%d",
    DateFormat.ISO_TIME: "%Y-%m-%d %H:%M:%S",
    DateFormat.ISO_SLASH: "%Y/%m/%d",
    DateFormat.COMPACT: "%Y%m%d",
    DateFormat.MONTH_FIRST: "%m/%d/%Y",
    DateFormat.MONTH_FIRST_SHORT: "%m/%d/%y",
    DateFormat.MONTH_FIRST_DASH: "%m-%d-%Y",
    DateFormat.DAY_FIRST: "%d/%m/%Y",
    DateFormat.DAY_FIRST_SHORT: "%d/%m/%y",
    DateFormat.DAY_FIRST_DASH: "%d-%m-%Y",
    DateFormat.DAY_FIRST_DOT: "%d.%m.%Y",
    DateFormat.MONTH_NAME: "%b %d, %Y",
    DateFormat.DAY_MONTH_NAME: "%d %b %Y",
}


class SignConvention(StrEnum):
    NEGATIVE_IS_OUT = "negative_is_out"
    POSITIVE_IS_OUT = "positive_is_out"


class DecimalSeparator(StrEnum):
    POINT = "."
    COMMA = ","


class CsvMapping(BaseModel):
    """How to read one account's files. Columns are named by their header."""

    model_config = ConfigDict(extra="forbid")

    date_column: str = Field(min_length=1)
    date_format: DateFormat
    description_column: str = Field(min_length=1)
    merchant_column: str | None = None
    amount_column: str | None = None
    sign: SignConvention = SignConvention.NEGATIVE_IS_OUT
    debit_column: str | None = None
    credit_column: str | None = None
    decimal_separator: DecimalSeparator = DecimalSeparator.POINT

    @model_validator(mode="after")
    def check_columns(self) -> Self:
        pair = (self.debit_column, self.credit_column)
        if self.amount_column:
            if any(pair):
                raise ValueError("Choose one amount column, or debit and credit columns, not both.")
        elif not all(pair):
            raise ValueError("Choose an amount column, or both a debit and a credit column.")
        if len(set(self.columns)) != len(self.columns):
            raise ValueError("Each column can be used only once.")
        return self

    @property
    def columns(self) -> list[str]:
        names = (
            self.date_column,
            self.description_column,
            self.merchant_column,
            self.amount_column,
            self.debit_column,
            self.credit_column,
        )
        return [name for name in names if name]


class SuggestedMapping(BaseModel):
    """A best guess. A null field is one the user has to choose."""

    date_column: str | None
    date_format: DateFormat | None
    description_column: str | None
    merchant_column: str | None
    amount_column: str | None
    sign: SignConvention
    debit_column: str | None
    credit_column: str | None
    decimal_separator: DecimalSeparator


class Decision(StrEnum):
    IMPORT = "import"
    SKIP = "skip"


class RowStatus(StrEnum):
    NEW = "new"
    DUPLICATE = "duplicate"
    POSSIBLE_DUPLICATE = "possible_duplicate"


@dataclass(frozen=True, slots=True)
class Table:
    """The header and the rows below it. Row numbers match what a spreadsheet shows."""

    headers: list[str]
    rows: list[tuple[int, list[str]]]

    def column(self, name: str | None) -> list[str]:
        if name is None:
            return []
        index = self.headers.index(name)
        cells = (row[index] for _, row in self.rows if index < len(row))
        return [cell for cell in cells if cell]


@dataclass(frozen=True, slots=True)
class RowError:
    row: int
    column: str | None
    message: str

    def __str__(self) -> str:
        place = f"Row {self.row}, {self.column}" if self.column else f"Row {self.row}"
        return f"{place}: {self.message}"


@dataclass(slots=True)
class ParsedRow:
    row: int
    date: date
    amount: Decimal
    description: str
    merchant: str | None
    fingerprint: str = ""
    status: RowStatus = RowStatus.NEW
    matches: list[Transaction] = field(default_factory=list)


@dataclass(frozen=True, slots=True)
class Inspection:
    headers: list[str]
    sample_rows: list[list[str]]
    row_count: int
    date_formats: list[DateFormat]
    saved_mapping: CsvMapping | None
    suggested_mapping: SuggestedMapping


@dataclass(frozen=True, slots=True)
class Preview:
    rows: list[ParsedRow]
    errors: list[RowError]


@dataclass(frozen=True, slots=True)
class ImportResult:
    imported: int
    duplicates: int
    skipped: int


# Reading the file


def decode(data: bytes) -> str:
    if len(data) > MAX_FILE_BYTES:
        raise TallyError(f"The file is larger than {MAX_FILE_BYTES // 1024**2} MB. Split it up.")
    if b"\0" in data:
        raise TallyError("This is not a plain CSV file. Export it as CSV and try again.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        try:
            text = data.decode("cp1252")
        except UnicodeDecodeError:
            raise TallyError("The file's text encoding is not UTF-8 or Windows-1252.") from None
    if not text.strip():
        raise TallyError("The file is empty.")
    return text


def read_rows(text: str, delimiter: str) -> Iterator[tuple[int, list[str]]]:
    """Yield each row that is not blank, with its spreadsheet row number and trimmed cells."""
    # Strict mode reports an unclosed quote instead of swallowing the rest of the file.
    reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
    number = 0
    try:
        for number, cells in enumerate(reader, start=1):
            row = [cell.strip() for cell in cells]
            if any(row):
                yield number, row
    except csv.Error as error:
        raise TallyError(f"Row {number + 1}: the quotes or cells are malformed.") from error


def header_names(row: Sequence[str]) -> list[str]:
    """Give every column a unique name, because mappings refer to columns by name."""
    if len(row) > MAX_COLUMNS:
        raise TallyError(f"The file has more than {MAX_COLUMNS} columns. Check that it is a CSV.")
    names: list[str] = []
    for position, cell in enumerate(row, start=1):
        base = name = cell or f"Column {position}"
        copy = 2
        while name in names:
            name = f"{base} ({copy})"
            copy += 1
        names.append(name)
    return names


def collect_rows(rows: Iterable[tuple[int, list[str]]]) -> list[tuple[int, list[str]]]:
    collected = list(islice(rows, MAX_ROWS + 1))
    if len(collected) > MAX_ROWS:
        raise TallyError(f"The file has more than {MAX_ROWS:,} rows. Split it up.")
    return collected


def read_table(text: str, columns: Sequence[str]) -> Table:
    """Find the row that names every mapped column. Anything above it is a preamble."""
    for delimiter in DELIMITERS:
        rows = read_rows(text, delimiter)
        try:
            header = next(
                (names for _, row in rows if has_all(names := header_names(row), columns))
            )
        except StopIteration, TallyError:
            continue
        return Table(header, collect_rows(rows))
    wanted = ", ".join(columns)
    raise TallyError(f"No row in this file has all of these columns: {wanted}.")


def has_all(names: Sequence[str], columns: Sequence[str]) -> bool:
    return set(columns) <= set(names)


# Reading cells


def parse_date(text: str, date_format: DateFormat) -> date:
    try:
        day = date.strptime(text, STRPTIME[date_format])
    except ValueError:
        raise ValueError(f'"{shorten(text)}" is not a date like {date_format}.') from None
    if day.year < EARLIEST_YEAR:
        raise ValueError(f'"{shorten(text)}" is too far in the past.')
    return day


def parse_amount(text: str, separator: DecimalSeparator) -> Decimal:
    """Read an amount as printed by a bank. Anything ambiguous is an error, never a guess."""
    # NFKC turns non-breaking and narrow spaces into plain ones.
    cleaned = unicodedata.normalize("NFKC", text).replace("\N{MINUS SIGN}", "-")
    cleaned = "".join(c for c in cleaned if unicodedata.category(c) != "Sc").strip()
    negative = False
    for pattern in (r"\((.*)\)", r"-(.*)", r"(.*)-"):
        if match := re.fullmatch(pattern, cleaned):
            negative, cleaned = True, match[1].strip()
            break
    else:
        cleaned = cleaned.removeprefix("+").strip()
    point, group = (r"\.", ",") if separator is DecimalSeparator.POINT else (",", r"\.")
    number = rf"(\d{{1,3}}(?:([{group} '\u2019])\d{{3}})(?:\2\d{{3}})*|\d*)(?:{point}(\d{{1,2}}))?"
    match = re.fullmatch(number, cleaned, re.ASCII)
    if match is None or not (match[1] or match[3]):
        raise ValueError(f'"{shorten(text)}" is not an amount.')
    whole = re.sub(r"\D", "", match[1]) or "0"
    if len(whole) > 12:
        raise ValueError(f'"{shorten(text)}" is too large.')
    amount = Decimal(f"{whole}.{(match[3] or '').ljust(2, '0')}")
    return -amount if negative and amount else amount


def shorten(text: str) -> str:
    return text if len(text) <= 40 else f"{text[:40]}…"


class CellError(Exception):
    def __init__(self, column: str | None, message: str) -> None:
        super().__init__(message)
        self.column = column
        self.message = message


def read_amount(cells: Mapping[str, str], mapping: CsvMapping) -> Decimal:
    def read(column: str) -> Decimal | None:
        if not cells[column]:
            return None
        try:
            return parse_amount(cells[column], mapping.decimal_separator)
        except ValueError as error:
            raise CellError(column, str(error)) from None

    if mapping.amount_column:
        amount = read(mapping.amount_column)
        if amount is None:
            raise CellError(mapping.amount_column, "The amount is empty.")
        return -amount if mapping.sign is SignConvention.POSITIVE_IS_OUT and amount else amount

    assert mapping.debit_column and mapping.credit_column  # noqa: S101
    debit, credit = read(mapping.debit_column), read(mapping.credit_column)
    both = f"{mapping.debit_column} / {mapping.credit_column}"
    if debit is None and credit is None:
        raise CellError(both, "Both amounts are empty.")
    if debit and credit:
        raise CellError(both, "Both amounts are filled in.")
    # The column decides the direction. Some banks also print debits with a minus sign.
    return -abs(debit) if debit else abs(credit or Decimal("0.00"))


def parse_row(number: int, cells: Mapping[str, str], mapping: CsvMapping) -> ParsedRow:
    for column in (mapping.date_column, mapping.description_column):
        if not cells[column]:
            raise CellError(column, "The cell is empty.")
    try:
        day = parse_date(cells[mapping.date_column], mapping.date_format)
    except ValueError as error:
        raise CellError(mapping.date_column, str(error)) from None
    return ParsedRow(
        row=number,
        date=day,
        amount=read_amount(cells, mapping),
        description=cells[mapping.description_column],
        merchant=(cells[mapping.merchant_column] or None) if mapping.merchant_column else None,
    )


def fingerprint(row: ParsedRow, occurrence: int) -> str:
    parts = [row.date.isoformat(), f"{row.amount:.2f}", row.description, occurrence]
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


def parse_file(data: bytes, mapping: CsvMapping) -> Preview:
    table = read_table(decode(data), mapping.columns)
    rows: list[ParsedRow] = []
    errors: list[RowError] = []
    seen: Counter[tuple[date, Decimal, str]] = Counter()
    width = len(table.headers)
    for number, values in table.rows:
        if any(values[width:]):
            errors.append(RowError(number, None, "This row has more cells than the header."))
            continue
        padded = values + [""] * (width - len(values))
        try:
            row = parse_row(number, dict(zip(table.headers, padded, strict=False)), mapping)
        except CellError as error:
            errors.append(RowError(number, error.column, error.message))
            continue
        key = (row.date, row.amount, row.description)
        seen[key] += 1
        row.fingerprint = fingerprint(row, seen[key])
        rows.append(row)
    if not rows and not errors:
        raise TallyError("The file has a header but no transactions.")
    return Preview(rows, errors)


# Suggesting a mapping

DATE_NAMES = ("transaction date", "trans date", "date", "posted date", "posting date", "post date")
DESCRIPTION_NAMES = (
    "description",
    "original description",
    "transaction description",
    "details",
    "memo",
    "narrative",
    "name",
    "payee",
)
MERCHANT_NAMES = ("merchant", "merchant name", "payee")
AMOUNT_NAMES = ("amount", "transaction amount", "value")
DEBIT_NAMES = ("debit", "debit amount", "withdrawal", "withdrawals", "money out", "paid out")
CREDIT_NAMES = ("credit", "credit amount", "deposit", "deposits", "money in", "paid in")


def find_column(headers: Sequence[str], names: Sequence[str]) -> str | None:
    """Match header names without case, punctuation, or a note such as "(USD)"."""
    plain = {
        " ".join(re.findall(r"\w+", re.sub(r"\(.*?\)", "", header.casefold()))): header
        for header in reversed(headers)
    }
    return next((plain[name] for name in names if name in plain), None)


def fitting_date_formats(values: Sequence[str]) -> list[DateFormat]:
    def fits(date_format: DateFormat) -> bool:
        try:
            for value in values:
                parse_date(value, date_format)
        except ValueError:
            return False
        return True

    return [date_format for date_format in DateFormat if values and fits(date_format)]


def parse_all(values: Iterable[str], separator: DecimalSeparator) -> list[Decimal] | None:
    try:
        return [parse_amount(value, separator) for value in values]
    except ValueError:
        return None


def looks_like_data(row: Sequence[str]) -> bool:
    has_date = any(fitting_date_formats([cell]) for cell in row)
    return has_date and any(
        parse_all([cell], separator) for cell in row if cell for separator in DecimalSeparator
    )


def guess_table(text: str) -> Table:
    """Pick the delimiter that gives the most cells, then the row just above the first data row."""
    best: tuple[int, str] = (0, "")
    for delimiter in DELIMITERS:
        try:
            widths = Counter(len(r) for _, r in islice(read_rows(text, delimiter), DETECTION_ROWS))
        except TallyError:
            continue
        cells = max((width * count for width, count in widths.items() if width > 1), default=0)
        best = max(best, (cells, delimiter), key=lambda option: option[0])
    if not best[0]:
        # Reading as a normal CSV reports the malformed row, if that is the reason.
        collect_rows(read_rows(text, ","))
        raise TallyError("No columns were found. Export the file as CSV and try again.")
    rows = collect_rows(read_rows(text, best[1]))
    first = next((i for i, (_, row) in enumerate(rows) if looks_like_data(row)), None)
    if first == 0:
        raise TallyError("The file has no header row. Add column names as the first row.")
    if first is None:
        first = 1 + max(range(len(rows)), key=lambda i: sum(map(bool, rows[i][1])))
    return Table(header_names(rows[first - 1][1]), rows[first:])


def suggest_mapping(
    table: Table, account_type: AccountType
) -> tuple[SuggestedMapping, list[DateFormat]]:
    date_column = find_column(table.headers, DATE_NAMES)
    description = find_column(table.headers, DESCRIPTION_NAMES)
    merchant = find_column(table.headers, MERCHANT_NAMES)
    debit = find_column(table.headers, DEBIT_NAMES)
    credit = find_column(table.headers, CREDIT_NAMES)
    amount = None if debit and credit else find_column(table.headers, AMOUNT_NAMES)
    if not (debit and credit):
        debit = credit = None
    values = [v for column in (amount, debit, credit) for v in table.column(column)]
    separator, amounts = DecimalSeparator.POINT, parse_all(values, DecimalSeparator.POINT)
    if amounts is None and (parsed := parse_all(values, DecimalSeparator.COMMA)) is not None:
        separator, amounts = DecimalSeparator.COMMA, parsed
    # Most purchases on a card are money out, so mostly positive amounts mean positive is out.
    mostly_positive = sum(1 if a > 0 else -1 for a in amounts or [] if a) > 0
    inverted = bool(amount) and account_type == AccountType.CREDIT and mostly_positive
    formats = fitting_date_formats(table.column(date_column))
    suggestion = SuggestedMapping(
        date_column=date_column,
        # When day and month could be swapped, the user has to say which is right.
        date_format=formats[0] if len(formats) == 1 else None,
        description_column=description,
        merchant_column=merchant if merchant != description else None,
        amount_column=amount,
        sign=SignConvention.POSITIVE_IS_OUT if inverted else SignConvention.NEGATIVE_IS_OUT,
        debit_column=debit,
        credit_column=credit,
        decimal_separator=separator,
    )
    return suggestion, formats


# Working with an account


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
