import json
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tally.errors import TallyError
from tally.models import CategoryRule, PlaidItem, RecurringSeries, SyncRun, Transaction
from tally.models.enums import AccountType, RuleField, RuleMatch, RunKind, RunStatus
from tally.services import csv_import
from tally.services.csv_import import (
    CsvMapping,
    DateFormat,
    DecimalSeparator,
    parse_amount,
    parse_file,
)
from tally.services.default_categories import seed_categories
from tally.services.locks import sync_lock

FIXTURES = Path(__file__).parent / "fixtures"
MAPPING: dict[str, Any] = {
    "date_column": "Date",
    "date_format": "YYYY-MM-DD",
    "description_column": "Description",
    "amount_column": "Amount",
}
CHECKING_MAPPING = {
    "date_column": "Transaction Date",
    "date_format": "MM/DD/YYYY",
    "description_column": "Description",
    "merchant_column": "Merchant",
    "amount_column": "Amount",
}


def send(
    client: TestClient,
    step: str,
    account_id: int,
    data: bytes | str,
    mapping: dict[str, Any] | None = None,
    decisions: dict[str, str] | None = None,
) -> Any:
    form = {"account_id": str(account_id)}
    if mapping is not None:
        form["mapping"] = json.dumps(mapping)
    if decisions is not None:
        form["decisions"] = json.dumps(decisions)
    content = data.encode() if isinstance(data, str) else data
    return client.post(
        f"/api/imports{step}", data=form, files={"file": ("bank.csv", content, "text/csv")}
    )


def rows(*lines: str) -> str:
    return "\n".join(("Date,Description,Amount", *lines))


def parse(text: str, **changes: Any) -> csv_import.Preview:
    return parse_file(text.encode(), CsvMapping.model_validate({**MAPPING, **changes}))


def count(db: Session) -> int:
    return db.scalar(select(func.count()).select_from(Transaction)) or 0


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("12.5", "12.50"),
        (".99", "0.99"),
        ("+7", "7.00"),
        ("$1,234,567.89", "1234567.89"),
        ("-$50.00", "-50.00"),
        ("$-50.00", "-50.00"),
        ("($1,450.00)", "-1450.00"),
        ("\N{MINUS SIGN}3.10", "-3.10"),
        ("50.00-", "-50.00"),
        ("£1\N{NARROW NO-BREAK SPACE}234.00", "1234.00"),
        ("-0.00", "0.00"),
    ],
)
def test_amounts_are_read_exactly(text: str, expected: str) -> None:
    amount = parse_amount(text, DecimalSeparator.POINT)
    assert isinstance(amount, Decimal)
    assert str(amount) == expected


@pytest.mark.parametrize(
    "text",
    ["12,50", "1.234", "1,23,456", "1,234 567", "(-5)", "--5", "5 CR", "1e5", "NaN", "$", "1" * 13],
)
def test_ambiguous_amounts_are_rejected(text: str) -> None:
    with pytest.raises(ValueError):
        parse_amount(text, DecimalSeparator.POINT)


def test_decimal_commas() -> None:
    assert parse_amount("-1.234,56 €", DecimalSeparator.COMMA) == Decimal("-1234.56")
    with pytest.raises(ValueError):
        parse_amount("1,234.56", DecimalSeparator.COMMA)


def test_real_world_file_is_parsed() -> None:
    """BOM, preamble, blank lines, a quoted newline, symbols, separators, and parentheses."""
    data = (FIXTURES / "checking.csv").read_bytes()
    preview = parse_file(data, CsvMapping.model_validate(CHECKING_MAPPING))
    assert preview.errors == []
    assert [(row.row, row.amount, row.merchant) for row in preview.rows] == [
        (5, Decimal("-4.50"), "Corner Coffee"),
        (6, Decimal("-4.50"), "Corner Coffee"),
        (8, Decimal("2150.25"), None),
        (9, Decimal("-1450.00"), None),
    ]
    assert preview.rows[2].description == "EMPLOYER INC\r\nDIRECT DEPOSIT"
    assert len({row.fingerprint for row in preview.rows}) == 4


def test_debit_and_credit_columns_decide_direction() -> None:
    text = "Date,Description,Debit,Credit\n" + "\n".join(
        ["2026-12-01,a,5.00,", "2026-12-01,b,-5.00,0.00", "2026-12-01,c,,7.00"]
    )
    changes = {"amount_column": None, "debit_column": "Debit", "credit_column": "Credit"}
    assert [row.amount for row in parse(text, **changes).rows] == [-5, -5, 7]
    broken = parse(text + "\n2026-12-01,d,1,2\n2026-12-01,e,,", **changes)
    assert [(error.row, error.column) for error in broken.errors] == [
        (5, "Debit / Credit"),
        (6, "Debit / Credit"),
    ]


def test_positive_is_out_flips_the_sign() -> None:
    preview = parse(rows("2026-12-01,Shop,5.00"), sign="positive_is_out")
    assert preview.rows[0].amount == Decimal("-5.00")


def test_errors_name_the_row_and_column() -> None:
    preview = parse(
        rows(
            "2026-12-01,ok,1.00",
            "12/01/2026,x,1.00",
            "2026-12-01,,1.00",
            "2026-12-01,x,abc",
            "2026-12-01,x",
            "2026-12-01,SHOP, INC,1.00",
        )
    )
    assert [(error.row, error.column) for error in preview.errors] == [
        (3, "Date"),
        (4, "Description"),
        (5, "Amount"),
        (6, "Amount"),
        (7, None),
    ]


@pytest.mark.parametrize(
    ("data", "message"),
    [
        (b"", "empty"),
        (b"PK\x03\x04\x00\x00", "not a plain CSV"),
        (b"\x81\x8d", "encoding"),
        (b"Date,Other\n2026-12-01,1", "all of these columns"),
        (b"Date,Description,Amount\n", "no transactions"),
        (b'Date,Description,Amount\n2026-12-01,"open,1.00\n2026-12-02,x,2.00', "malformed"),
        (b"x" * (csv_import.MAX_FILE_BYTES + 1), "larger than 5 MB"),
        (b"Date,Description,Amount\n" + b"2026-12-01,x,1\n" * 10_001, "more than 10,000 rows"),
    ],
)
def test_unusable_files_are_rejected(data: bytes, message: str) -> None:
    with pytest.raises(TallyError, match=message):
        parse_file(data, CsvMapping.model_validate(MAPPING))


@pytest.mark.parametrize(
    "changes",
    [
        {"amount_column": None},
        {"debit_column": "Debit"},
        {"amount_column": None, "debit_column": "Debit"},
        {"amount_column": "Date"},
        {"date_format": "%Y"},
    ],
)
def test_incomplete_mappings_are_rejected(
    client: TestClient, db: Session, changes: dict[str, Any]
) -> None:
    account = make_account(db)
    db.commit()
    response = send(client, "/preview", account.id, rows("2026-12-01,x,1"), MAPPING | changes)
    assert response.status_code == 422


def test_inspect_suggests_a_mapping(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.commit()
    body = send(client, "/inspect", account.id, (FIXTURES / "checking.csv").read_bytes()).json()
    assert body["headers"] == ["Transaction Date", "Description", "Merchant", "Amount", "Balance"]
    assert body["row_count"] == len(body["sample_rows"]) == 4
    assert body["saved_mapping"] is None
    suggested = {key: value for key, value in body["suggested_mapping"].items() if value}
    assert suggested == CHECKING_MAPPING | {"sign": "negative_is_out", "decimal_separator": "."}


def test_inspect_reads_semicolons_cp1252_and_decimal_commas(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    db.commit()
    data = (FIXTURES / "semicolon_cp1252.csv").read_bytes()
    suggested = send(client, "/inspect", account.id, data).json()["suggested_mapping"]
    assert (suggested["debit_column"], suggested["credit_column"]) == ("Debit", "Credit")
    preview = send(client, "/preview", account.id, data, suggested).json()
    assert [(row["date"], row["description"], row["amount"]) for row in preview["rows"]] == [
        ("2026-12-03", "Café Zurück", "-1234.56"),
        ("2026-12-17", "Refund", "20.00"),
    ]


def test_inspect_leaves_an_ambiguous_date_format_to_the_user(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    db.commit()
    body = send(client, "/inspect", account.id, rows("01/02/2026,x,1.00")).json()
    assert body["suggested_mapping"]["date_format"] is None
    assert body["date_formats"] == [DateFormat.MONTH_FIRST, DateFormat.DAY_FIRST]


def test_inspect_detects_cards_that_print_purchases_as_positive(
    client: TestClient, db: Session
) -> None:
    card = make_account(db, type=AccountType.CREDIT)
    checking = make_account(db)
    db.commit()
    data = (FIXTURES / "credit_card.csv").read_bytes()
    signs = [
        send(client, "/inspect", account.id, data).json()["suggested_mapping"]["sign"]
        for account in (card, checking)
    ]
    assert signs == ["positive_is_out", "negative_is_out"]


def test_inspect_needs_a_header(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.commit()
    response = send(client, "/inspect", account.id, "2026-12-01,Shop,-1.00\n")
    assert response.status_code == 400
    assert "header" in response.json()["detail"]


def test_import_saves_rows_mapping_rules_and_run(client: TestClient, db: Session) -> None:
    account = make_account(db)
    category = seed_categories(db)["Coffee"]
    db.add(
        CategoryRule(
            position=1,
            field=RuleField.MERCHANT,
            match=RuleMatch.CONTAINS,
            value="coffee",
            category_id=category.id,
        )
    )
    db.commit()
    data = (FIXTURES / "checking.csv").read_bytes()
    response = send(client, "", account.id, data, CHECKING_MAPPING)
    assert response.json() == {"imported": 4, "duplicates": 0, "skipped": 0}

    saved = db.scalars(select(Transaction).order_by(Transaction.id)).all()
    assert [row.rule_category_id for row in saved] == [category.id, category.id, None, None]
    assert all(row.source == "csv" and row.reviewed_at is None for row in saved)
    assert saved[0].effective_date == saved[0].posted_date == date(2026, 12, 1)
    run = db.scalars(select(SyncRun)).one()
    assert (run.kind, run.status, run.added) == (RunKind.CSV, RunStatus.SUCCEEDED, 4)
    assert run.finished_at is not None
    inspected = send(client, "/inspect", account.id, data).json()
    assert inspected["saved_mapping"]["merchant_column"] == "Merchant"


def test_import_refreshes_recurring_charges(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.commit()
    data = rows(*(f"2026-{month:02}-05,STREAMING CO,-9.99" for month in range(6, 13)))
    send(client, "", account.id, data, MAPPING)
    series = db.scalars(select(RecurringSeries)).one()
    assert (series.cadence, series.next_date) == ("monthly", date(2027, 1, 5))


def test_importing_the_same_file_again_adds_nothing(client: TestClient, db: Session) -> None:
    """The file holds two identical purchases. Both are kept, and both are recognized later."""
    account = make_account(db)
    db.commit()
    data = (FIXTURES / "checking.csv").read_bytes()
    send(client, "", account.id, data, CHECKING_MAPPING)
    preview = send(client, "/preview", account.id, data, CHECKING_MAPPING).json()
    assert (preview["duplicate_count"], preview["new_count"]) == (4, 0)
    again = send(client, "", account.id, data, CHECKING_MAPPING)
    assert again.json() == {"imported": 0, "duplicates": 4, "skipped": 0}
    assert count(db) == 4


def test_same_file_can_go_into_two_accounts(client: TestClient, db: Session) -> None:
    accounts = [make_account(db), make_account(db)]
    db.commit()
    for account in accounts:
        result = send(client, "", account.id, rows("2026-12-01,Shop,-5.00"), MAPPING)
        assert result.json()["imported"] == 1


def test_possible_duplicates_are_within_three_days_and_the_same_amount(
    client: TestClient, db: Session
) -> None:
    account = make_account(db)
    existing = make_transaction(db, account, "-5", date(2026, 12, 10))
    make_transaction(db, account, "-9", date(2026, 12, 10), removed_at=func.now())
    make_transaction(db, make_account(db), "-7", date(2026, 12, 10))
    db.commit()
    data = rows(
        "2026-12-07,a,-5.00",
        "2026-12-13,b,-5.00",
        "2026-12-06,c,-5.00",
        "2026-12-14,d,-5.00",
        "2026-12-10,e,5.00",
        "2026-12-10,f,-9.00",
        "2026-12-10,g,-7.00",
    )
    preview = send(client, "/preview", account.id, data, MAPPING).json()
    flagged = [row for row in preview["rows"] if row["status"] == "possible_duplicate"]
    assert [row["description"] for row in flagged] == ["a", "b"]
    assert flagged[0]["matches"] == [
        {
            "transaction_id": existing.id,
            "date": "2026-12-10",
            "amount": "-5.00",
            "description": "Test purchase",
        }
    ]


def test_the_user_decides_on_possible_duplicates(client: TestClient, db: Session) -> None:
    account = make_account(db)
    make_transaction(db, account, "-5", date(2026, 12, 10))
    db.commit()
    data = rows("2026-12-10,a,-5.00", "2026-12-11,b,-5.00", "2026-12-11,c,-6.00")
    undecided = send(client, "", account.id, data, MAPPING)
    assert undecided.status_code == 409
    assert "row 2, 3" in undecided.json()["detail"]
    assert count(db) == 1

    first, second, _ = send(client, "/preview", account.id, data, MAPPING).json()["rows"]
    decisions = {first["fingerprint"]: "skip", second["fingerprint"]: "import"}
    result = send(client, "", account.id, data, MAPPING, decisions)
    assert result.json() == {"imported": 2, "duplicates": 0, "skipped": 1}
    assert set(db.scalars(select(Transaction.description))) == {"Test purchase", "b", "c"}


def test_decisions_for_another_file_are_rejected(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.commit()
    data = rows("2026-12-10,a,-5.00")
    assert send(client, "", account.id, data, MAPPING, {"nope": "skip"}).status_code == 400


def test_one_bad_row_saves_nothing(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.commit()
    data = rows("2026-12-10,a,-5.00", "2026-12-10,b,oops")
    response = send(client, "", account.id, data, MAPPING)
    assert response.status_code == 400
    assert "Row 3, Amount" in response.json()["detail"]
    assert count(db) == 0
    db.refresh(account)
    assert account.csv_mapping is None
    assert db.scalars(select(SyncRun)).one().status == RunStatus.FAILED


def test_a_crash_saves_nothing_and_hides_the_details(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    def crash(*_: object) -> None:
        raise RuntimeError("private detail")

    account = make_account(db)
    db.commit()
    monkeypatch.setattr(csv_import, "refresh_recurring", crash)
    mapping = CsvMapping.model_validate(MAPPING)
    data = rows("2026-12-10,a,-5.00").encode()
    with pytest.raises(RuntimeError):
        csv_import.import_file(db, account.id, data, mapping, {}, date(2026, 12, 23))
    assert count(db) == 0
    run = db.scalars(select(SyncRun)).one()
    assert run.status == RunStatus.FAILED
    assert "private" not in (run.error or "")


def test_import_waits_for_a_running_sync(client: TestClient, db: Session) -> None:
    account = make_account(db)
    db.commit()
    with sync_lock():
        response = send(client, "", account.id, rows("2026-12-10,a,-5.00"), MAPPING)
    assert response.status_code == 409
    assert count(db) == 0


def test_only_csv_accounts_accept_files(client: TestClient, db: Session) -> None:
    item = PlaidItem(
        provider_item_id="item", encrypted_access_token="x", institution_name="Sample Bank"
    )
    db.add(item)
    db.flush()
    account = make_account(db, plaid_item_id=item.id)
    db.commit()
    data = rows("2026-12-10,a,-5.00")
    for step, mapping in (("/inspect", None), ("/preview", MAPPING), ("", MAPPING)):
        assert send(client, step, account.id, data, mapping).status_code == 400
        assert send(client, step, 999, data, mapping).status_code == 404
    assert count(db) == 0


def test_too_many_columns_are_rejected() -> None:
    with pytest.raises(TallyError, match="columns"):
        csv_import.header_names([""] * (csv_import.MAX_COLUMNS + 1))


def test_negative_credit_is_a_reversed_deposit() -> None:
    changes = {"amount_column": None, "debit_column": "Debit", "credit_column": "Credit"}
    mapping = csv_import.CsvMapping.model_validate({**MAPPING, **changes})
    assert csv_import.read_amount({"Debit": "", "Credit": "-50.00"}, mapping) == Decimal(-50)
