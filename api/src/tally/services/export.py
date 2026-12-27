"""Write transactions as a CSV file for a spreadsheet."""

import csv
from collections.abc import Iterator, Mapping
from io import StringIO

from sqlalchemy import select
from sqlalchemy.orm import Session, contains_eager, selectinload

from tally.models import Category, Transaction
from tally.models.enums import CategoryKind
from tally.services.reporting import reporting_lines, visible
from tally.services.transactions import TransactionQuery, displayed_category, filter_conditions

HEADERS = (
    "Date",
    "Name",
    "Bank description",
    "Category",
    "Amount",
    "Currency",
    "Account",
    "Note",
    "Counts toward totals",
)


def safe_text(text: str) -> str:
    """Spreadsheets run text that starts like a formula, so put an apostrophe before it."""
    return f"'{text}" if text.startswith(("=", "+", "-", "@", "\t", "\r")) else text


def export_rows(
    db: Session, query: TransactionQuery, categories: Mapping[int, Category]
) -> Iterator[str]:
    """One line per transaction, or one per part of a split. A category only gets its own parts."""
    rows = db.scalars(
        visible()
        .where(*filter_conditions(query))
        .options(contains_eager(Transaction.account), selectinload(Transaction.splits))
        .order_by(Transaction.effective_date.desc(), Transaction.id.desc())
    ).all()
    lines = reporting_lines()
    counted = {
        (id_, category_id)
        for id_, category_id in db.execute(
            select(lines.c.transaction_id, lines.c.category_id).where(
                lines.c.kind != CategoryKind.TRANSFER
            )
        )
    }
    # The mark tells Excel that the file is UTF-8.
    yield "\ufeff" + write_line(HEADERS)
    for row in rows:
        parts = [(split.category_id, split.amount, split.note) for split in row.splits]
        for category_id, amount, note in parts or [(displayed_category(row)[0], row.amount, "")]:
            other = query.category_id is not None and category_id != query.category_id
            if parts and (other or (query.uncategorized and category_id is not None)):
                continue
            yield write_line(
                (
                    row.effective_date.isoformat(),
                    safe_text(row.merchant or row.description),
                    safe_text(row.description),
                    safe_text(categories[category_id].name if category_id is not None else ""),
                    str(amount),
                    row.account.currency,
                    safe_text(row.account.name),
                    safe_text("; ".join(text for text in (row.notes, note) if text)),
                    "yes" if (row.id, category_id) in counted else "no",
                )
            )


def write_line(values: tuple[str, ...]) -> str:
    line = StringIO()
    csv.writer(line).writerow(values)
    return line.getvalue()
