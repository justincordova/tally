"""Guess how to read a CSV file, so most files need no setup."""

import re
from collections import Counter
from collections.abc import Iterable, Sequence
from decimal import Decimal
from itertools import islice

from pydantic import BaseModel

from tally.errors import TallyError
from tally.models.enums import AccountType
from tally.services.csv_file import (
    DELIMITERS,
    DateFormat,
    DecimalSeparator,
    SignConvention,
    Table,
    collect_rows,
    header_names,
    parse_amount,
    parse_date,
    read_rows,
)

DETECTION_ROWS = 50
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


def find_column(headers: Sequence[str], names: Sequence[str]) -> str | None:
    """Match header names without case, punctuation, or a note such as "(USD)"."""
    plain = {
        " ".join(re.findall(r"\w+", re.sub(r"\(.*?\)", "", header.casefold()))): header
        for header in reversed(headers)
    }
    return next((plain[name] for name in names if name in plain), None)


def reads_date(value: str, date_format: DateFormat) -> bool:
    try:
        parse_date(value, date_format)
    except ValueError:
        return False
    return True


def reads_amount(value: str, separator: DecimalSeparator) -> bool:
    try:
        parse_amount(value, separator)
    except ValueError:
        return False
    return True


def fitting_date_formats(values: Sequence[str]) -> list[DateFormat]:
    """The formats that read every date. Cells that aren't dates, such as "Pending", don't count."""
    dates = [value for value in values if any(reads_date(value, f) for f in DateFormat)]
    return [f for f in DateFormat if dates and all(reads_date(value, f) for value in dates)]


def guess_amounts(values: Iterable[str]) -> tuple[DecimalSeparator, list[Decimal]]:
    """The decimal separator that reads every amount, and the amounts. Other cells don't count."""
    amounts = [value for value in values if any(reads_amount(value, s) for s in DecimalSeparator)]
    for separator in DecimalSeparator:
        if all(reads_amount(value, separator) for value in amounts):
            return separator, [parse_amount(value, separator) for value in amounts]
    return DecimalSeparator.POINT, []


def looks_like_data(row: Sequence[str]) -> bool:
    has_date = any(fitting_date_formats([cell]) for cell in row)
    return has_date and any(
        reads_amount(cell, separator) for cell in row if cell for separator in DecimalSeparator
    )


def guess_table(text: str) -> Table:
    """Pick the delimiter that gives the most cells, then the row just above the first data row."""
    best: tuple[int, str] = (0, "")
    for delimiter in DELIMITERS:
        try:
            widths = Counter(len(r) for _, r in islice(read_rows(text, delimiter), DETECTION_ROWS))
        except TallyError:
            continue  # The wrong delimiter can make the quotes look broken.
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
    separator, amounts = guess_amounts(values)
    # Most purchases on a card are money out, so mostly positive amounts mean positive is out.
    mostly_positive = sum(1 if a > 0 else -1 for a in amounts if a) > 0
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
