"""Read a bank's CSV file into rows. Nothing here touches the database."""

import csv
import hashlib
import io
import json
import re
import unicodedata
from collections import Counter
from collections.abc import Iterable, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from enum import StrEnum
from itertools import islice
from typing import Self

from pydantic import BaseModel, ConfigDict, Field, model_validator

from tally.errors import TallyError
from tally.models import Transaction

MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_COLUMNS = 200
MAX_ROWS = 10_000
DELIMITERS = (",", ";", "\t", "|")
EARLIEST_YEAR = 1970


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
class Preview:
    rows: list[ParsedRow]
    errors: list[RowError]

    @property
    def new_money_out(self) -> list[Decimal]:
        """What each new row spends, as positive amounts."""
        return [-row.amount for row in self.rows if row.status is RowStatus.NEW and row.amount < 0]

    @property
    def new_money_in(self) -> list[Decimal]:
        return [row.amount for row in self.rows if row.status is RowStatus.NEW and row.amount > 0]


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


def data_rows(rows: Iterable[tuple[int, list[str]]]) -> list[tuple[int, list[str]]]:
    """The rows below the header, unless there are too many."""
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
        return Table(header, data_rows(rows))
    wanted = ", ".join(columns)
    raise TallyError(f"No row in this file has all of these columns: {wanted}.")


def has_all(names: Sequence[str], columns: Sequence[str]) -> bool:
    return set(columns) <= set(names)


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
    # Some banks print debits with a minus sign. A negative credit is a reversed deposit.
    return -abs(debit) if debit else credit or Decimal("0.00")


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
