from datetime import date
from typing import Annotated

from fastapi import APIRouter, File, Form, UploadFile
from pydantic import BaseModel, Field, Json

from tally.clock import today
from tally.db import DbSession
from tally.routes.deps import AppSettings
from tally.schemas import Money
from tally.services import csv_import
from tally.services.csv_file import MAX_FILE_BYTES, CsvMapping, DateFormat, ParsedRow, RowStatus
from tally.services.csv_import import Decision
from tally.services.csv_suggest import SuggestedMapping

router = APIRouter(prefix="/imports", tags=["imports"])

MAX_ERRORS_SHOWN = 100

CsvFile = Annotated[UploadFile, File(description="The CSV file. Send it again for each step.")]
AccountId = Annotated[int, Form()]
MappingForm = Annotated[Json[CsvMapping], Form(description="A CsvMapping as JSON text.")]
DecisionsForm = Annotated[
    Json[dict[str, Decision]],
    Form(description='JSON text: row fingerprint to "import" or "skip".'),
]


class InspectOut(BaseModel):
    headers: list[str]
    sample_rows: list[list[str]]
    row_count: int
    date_formats: list[DateFormat] = Field(
        description="Formats that fit every date in the suggested column."
    )
    saved_mapping: CsvMapping | None = Field(
        description="The account's last mapping. Null if this file lacks its columns."
    )
    suggested_mapping: SuggestedMapping


class MatchOut(BaseModel):
    transaction_id: int
    date: date
    amount: Money
    description: str


class RowOut(BaseModel):
    row: int = Field(description="The row number a spreadsheet shows.")
    date: date
    amount: Money
    description: str
    merchant: str | None
    fingerprint: str
    status: RowStatus
    matches: list[MatchOut]


class RowErrorOut(BaseModel):
    row: int
    column: str | None
    message: str


class PreviewOut(BaseModel):
    rows: list[RowOut]
    errors: list[RowErrorOut] = Field(description=f"The first {MAX_ERRORS_SHOWN} errors.")
    error_count: int
    new_count: int
    duplicate_count: int
    possible_duplicate_count: int


class ImportOut(BaseModel):
    imported: int
    duplicates: int
    skipped: int


def read_upload(file: UploadFile) -> bytes:
    # One extra byte is enough for the service to see that the file is too large.
    return file.file.read(MAX_FILE_BYTES + 1)


def row_out(row: ParsedRow) -> RowOut:
    return RowOut(
        row=row.row,
        date=row.date,
        amount=row.amount,
        description=row.description,
        merchant=row.merchant,
        fingerprint=row.fingerprint,
        status=row.status,
        matches=[
            MatchOut(
                transaction_id=match.id,
                date=match.posted_date,
                amount=match.amount,
                description=match.description,
            )
            for match in row.matches
        ],
    )


@router.post("/inspect")
def inspect_file(file: CsvFile, account_id: AccountId, db: DbSession) -> InspectOut:
    found = csv_import.inspect_file(db, account_id, read_upload(file))
    return InspectOut(
        headers=found.headers,
        sample_rows=found.sample_rows,
        row_count=found.row_count,
        date_formats=found.date_formats,
        saved_mapping=found.saved_mapping,
        suggested_mapping=found.suggested_mapping,
    )


@router.post("/preview")
def preview_file(
    file: CsvFile, account_id: AccountId, mapping: MappingForm, db: DbSession
) -> PreviewOut:
    preview = csv_import.preview_file(db, account_id, read_upload(file), mapping)
    statuses = [row.status for row in preview.rows]
    return PreviewOut(
        rows=[row_out(row) for row in preview.rows],
        errors=[
            RowErrorOut(row=error.row, column=error.column, message=error.message)
            for error in preview.errors[:MAX_ERRORS_SHOWN]
        ],
        error_count=len(preview.errors),
        new_count=statuses.count(RowStatus.NEW),
        duplicate_count=statuses.count(RowStatus.DUPLICATE),
        possible_duplicate_count=statuses.count(RowStatus.POSSIBLE_DUPLICATE),
    )


@router.post("")
def import_file(
    file: CsvFile,
    account_id: AccountId,
    mapping: MappingForm,
    db: DbSession,
    settings: AppSettings,
    decisions: DecisionsForm = {},  # noqa: B006
) -> ImportOut:
    result = csv_import.import_file(
        db, account_id, read_upload(file), mapping, decisions, today(settings)
    )
    return ImportOut(imported=result.imported, duplicates=result.duplicates, skipped=result.skipped)
