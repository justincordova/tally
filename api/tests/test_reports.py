import csv
from datetime import date
from io import StringIO
from typing import Any

from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tally.models import TransactionSplit
from tally.services.default_categories import seed_categories


def export(client: TestClient, **filters: Any) -> list[dict[str, str]]:
    response = client.get("/api/transactions/export", params=filters)
    assert response.status_code == 200
    assert response.text.startswith("\ufeff")
    return list(csv.DictReader(StringIO(response.text.removeprefix("\ufeff"))))


def test_export_writes_split_parts_that_add_up(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    dining, gas = categories["Dining"], categories["Gas"]
    account = make_account(db)
    row = make_transaction(db, account, "-30", merchant="Road Stop", notes="trip")
    row.splits = [
        TransactionSplit(category_id=dining.id, amount=-20, note="lunch"),
        TransactionSplit(category_id=gas.id, amount=-10),
    ]
    make_transaction(db, account, "-5", merchant="Kiosk", excluded=True)
    db.commit()
    kiosk, lunch, fuel = export(client)
    assert (kiosk["Category"], kiosk["Counts toward totals"]) == ("", "no")
    assert (lunch["Category"], lunch["Amount"], lunch["Note"]) == (
        "Dining",
        "-20.00",
        "trip; lunch",
    )
    assert (fuel["Category"], fuel["Amount"], fuel["Note"]) == ("Gas", "-10.00", "trip")
    # A category gets only its own part, and other filters work like the list's.
    assert [part["Amount"] for part in export(client, category_id=gas.id)] == ["-10.00"]
    assert [part["Name"] for part in export(client, search="kiosk")] == ["Kiosk"]


def test_export_cannot_carry_a_formula(client: TestClient, db: Session) -> None:
    make_transaction(db, make_account(db, name="+Joint"), "-5", description='=HYPERLINK("x")')
    db.commit()
    [row] = export(client)
    assert row["Name"] == '\'=HYPERLINK("x")'
    assert row["Account"] == "'+Joint"
    assert row["Amount"] == "-5.00"


def test_report_nets_refunds_and_averages_finished_months(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    dining, salary = categories["Dining"], categories["Paycheck"]
    account = make_account(db)
    for amount, day in (("-60", 10), ("-50", 11), ("20", 11), ("-15", 12)):
        make_transaction(db, account, amount, date(2026, day, 3), user_category_id=dining.id)
    make_transaction(db, account, "900", date(2026, 11, 3), user_category_id=salary.id)
    make_transaction(db, account, "-7", date(2026, 12, 3))
    db.commit()
    body = client.get("/api/reports/spending", params={"from": "2026-10", "to": "2027-03"}).json()
    # The future is left out, and the unfinished month doesn't count toward the average.
    assert body["months"] == ["2026-10", "2026-11", "2026-12"]
    first, second = body["rows"]
    assert first["category"]["name"] == "Dining"
    assert first["amounts"] == ["60.00", "30.00", "15.00"]
    assert (first["total"], first["average"]) == ("105.00", "45.00")
    assert (second["category"], second["total"]) == (None, "7.00")
    assert body["spending"]["amounts"] == ["60.00", "30.00", "22.00"]
    assert body["income"]["amounts"] == ["0.00", "900.00", "0.00"]


def test_report_ranges_have_a_limit(client: TestClient) -> None:
    path = "/api/reports/spending"
    assert client.get(path, params={"from": "2020-01", "to": "2026-12"}).status_code == 400
    assert client.get(path, params={"from": "x", "to": "2026-12"}).status_code == 422
    empty = client.get(path, params={"from": "2027-01", "to": "2027-02"}).json()
    assert (empty["months"], empty["rows"]) == ([], [])


def test_export_says_what_counts(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    account = make_account(db)
    make_transaction(db, account, "-1", merchant="Counts")
    make_transaction(db, account, "-2", merchant="Excluded", excluded=True)
    transfer = categories["Transfer"].id
    make_transaction(db, account, "-3", merchant="Moved", user_category_id=transfer)
    make_transaction(db, make_account(db, name="Euros", currency="EUR"), "-4", merchant="Abroad")
    db.commit()
    counted = {row["Name"]: row["Counts toward totals"] for row in export(client)}
    assert counted == {"Counts": "yes", "Excluded": "no", "Moved": "no", "Abroad": "no"}
