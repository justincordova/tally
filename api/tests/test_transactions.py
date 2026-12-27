from datetime import date
from decimal import Decimal
from itertools import product
from typing import Any

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from pydantic import BaseModel, ValidationError
from sqlalchemy import event, func, select
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.db import get_engine
from tally.models import Account, RecurringSeries, Transaction, TransactionSplit
from tally.models.enums import AccountType, Cadence, SeriesStatus
from tally.schemas import Money
from tally.services.default_categories import seed_categories
from tally.services.reporting import displayed_category_id
from tally.services.transactions import CategorySource, displayed_category

URL = "/api/transactions"


class Priced(BaseModel):
    amount: Money


def ids(client: TestClient, **params: Any) -> list[int]:
    response = client.get(URL, params=params)
    assert response.status_code == 200, response.text
    return [item["id"] for item in response.json()["items"]]


def add_splits(db: Session, transaction: Transaction, *parts: tuple[int | None, str]) -> None:
    transaction.splits = [
        TransactionSplit(category_id=category_id, amount=Decimal(amount))
        for category_id, amount in parts
    ]
    db.flush()


@pytest.mark.parametrize(
    ("text", "expected"), [("-12.5", "-12.50"), ("7", "7.00"), ("-0.00", "0.00")]
)
def test_money_is_always_a_two_decimal_string(text: str, expected: str) -> None:
    assert Priced.model_validate({"amount": text}).model_dump_json() == f'{{"amount":"{expected}"}}'


@pytest.mark.parametrize(
    "value", [1.5, 1, True, None, "1.555", "1e3", "NaN", " 1", "1\n", "1_000", "", "1" * 13]
)
def test_money_rejects_anything_but_a_plain_decimal_string(value: object) -> None:
    with pytest.raises(ValidationError):
        Priced.model_validate({"amount": value})


def test_money_schema_is_a_string_in_both_directions() -> None:
    for mode in ("validation", "serialization"):
        schema = Priced.model_json_schema(mode=mode)
        assert schema["properties"]["amount"]["type"] == "string"


def test_list_requires_login(anonymous: TestClient) -> None:
    assert anonymous.get(URL).status_code == 401


def test_row_shows_account_category_and_original_values(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    row = make_transaction(
        db,
        make_account(db),
        "-12.5",
        merchant="Cafe",
        description="CAFE 0042 NYC",
        rule_category_id=dining.id,
        pending=True,
    )
    db.commit()
    page = client.get(URL).json()
    assert page["next_cursor"] is None
    assert page["items"] == [
        {
            "id": row.id,
            "account_id": row.account_id,
            "account_name": "Checking",
            "currency": "USD",
            "effective_date": "2026-12-01",
            "posted_date": "2026-12-01",
            "bank_date": "2026-12-01",
            "counted_on": None,
            "source": "demo",
            "amount": "-12.50",
            "merchant": "Cafe",
            "description": "CAFE 0042 NYC",
            "pending": True,
            "category": {
                "id": dining.id,
                "name": "Dining",
                "icon": "utensils",
                "kind": "expense",
            },
            "category_source": "rule",
            "on_loan": False,
            "splits": [],
            "notes": "",
            "excluded": False,
            "reviewed": False,
            "auto_reviewed": False,
            "recurring_series_id": None,
        }
    ]


def test_category_source_follows_priority(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    account = make_account(db)
    gas, dining, coffee = (categories[name].id for name in ("Gas", "Dining", "Coffee"))
    make_transaction(db, account, "-1")
    make_transaction(db, account, "-1", plaid_category_id=gas)
    make_transaction(db, account, "-1", plaid_category_id=gas, rule_category_id=dining)
    make_transaction(
        db,
        account,
        "-1",
        plaid_category_id=gas,
        rule_category_id=dining,
        user_category_id=coffee,
    )
    db.commit()
    items = client.get(URL).json()["items"]
    shown = [
        (item["category"] and item["category"]["name"], item["category_source"]) for item in items
    ]
    assert shown == [("Coffee", "manual"), ("Dining", "rule"), ("Gas", "plaid"), (None, "none")]
    assert ids(client, category_id=gas) == [2]


def test_removed_and_hidden_rows_are_not_listed(client: TestClient, db: Session) -> None:
    make_transaction(db, make_account(db), "-1", removed_at=func.now())
    make_transaction(db, make_account(db, hidden=True), "-1")
    db.commit()
    assert ids(client) == []
    assert client.patch(f"{URL}/1", json={"notes": "x"}).status_code == 404


def test_search_covers_text_fields_and_escapes_wildcards(client: TestClient, db: Session) -> None:
    account = make_account(db)
    make_transaction(db, account, "-1", merchant="Blue Bottle")
    make_transaction(db, account, "-1", description="BLUE APRON")
    make_transaction(db, account, "-1", notes="a blue one")
    make_transaction(db, account, "-1", notes="100% off_sale")
    db.commit()
    assert ids(client, search="blue") == [3, 2, 1]
    assert ids(client, search="0% o") == [4]
    assert ids(client, search="f_s") == [4]
    assert ids(client, search="b_ue") == ids(client, search="%blue") == []


def test_filters_narrow_the_list(client: TestClient, db: Session) -> None:
    account = make_account(db)
    make_transaction(db, account, "-10", date(2026, 12, 1), reviewed_at=utc_now())
    make_transaction(db, account, "-50", date(2026, 12, 2), excluded=True)
    make_transaction(db, make_account(db), "90", date(2026, 12, 3), pending=True)
    db.commit()
    assert ids(client, account_id=account.id) == [2, 1]
    assert ids(client, date_from="2026-12-02", date_to="2026-12-02") == [2]
    assert ids(client, reviewed=True) == [1]
    assert ids(client, reviewed=False) == [3, 2]
    assert ids(client, excluded=True) == [2]
    assert ids(client, pending=True) == [3]
    assert ids(client, amount_min="-10", amount_max="0") == [1]


def test_category_filters_use_splits_instead_of_the_whole_row(
    client: TestClient, db: Session
) -> None:
    categories = seed_categories(db)
    dining, gas = categories["Dining"].id, categories["Gas"].id
    account = make_account(db)
    make_transaction(db, account, "-5", user_category_id=dining)
    split = make_transaction(db, account, "-10", user_category_id=gas)
    add_splits(db, split, (dining, "-6"), (None, "-4"))
    make_transaction(db, account, "-7")
    make_transaction(db, make_account(db, type=AccountType.LOAN), "7")
    db.commit()
    assert ids(client, category_id=dining) == [2, 1]
    assert ids(client, category_id=gas) == []
    assert ids(client, uncategorized=True) == [3, 2]


def test_pages_stay_stable_when_dates_tie_and_rows_arrive(client: TestClient, db: Session) -> None:
    account = make_account(db)
    for _ in range(5):
        make_transaction(db, account, "-1")
    make_transaction(db, account, "-1", date(2026, 11, 1))
    db.commit()
    first = client.get(URL, params={"limit": 3}).json()
    make_transaction(db, account, "-1", date(2026, 12, 9))
    db.commit()
    second = client.get(URL, params={"limit": 3, "cursor": first["next_cursor"]}).json()
    assert [item["id"] for item in first["items"] + second["items"]] == [5, 4, 3, 2, 1, 6]
    assert second["next_cursor"] is None


def test_bad_cursor_and_limit_are_rejected(client: TestClient) -> None:
    assert client.get(URL, params={"cursor": "nonsense"}).status_code == 400
    assert client.get(URL, params={"limit": 201}).status_code == 422


def test_list_uses_the_same_number_of_queries_for_more_rows(
    client: TestClient, db: Session
) -> None:
    dining = seed_categories(db)["Dining"].id
    for _ in range(6):
        row = make_transaction(db, make_account(db), "-10")
        add_splits(db, row, (dining, "-6"), (None, "-4"))
    db.commit()

    def count_queries(limit: int) -> int:
        statements: list[str] = []

        def record(*args: Any) -> None:
            statements.append(args[2])

        event.listen(get_engine(), "before_cursor_execute", record)
        try:
            assert len(ids(client, limit=limit)) == limit
        finally:
            event.remove(get_engine(), "before_cursor_execute", record)
        return len(statements)

    assert count_queries(1) == count_queries(6)


def test_null_category_resets_but_an_omitted_one_is_kept(client: TestClient, db: Session) -> None:
    categories = seed_categories(db)
    dining, gas = categories["Dining"].id, categories["Gas"].id
    make_transaction(db, make_account(db), "-5", plaid_category_id=gas)
    db.commit()

    body = client.patch(f"{URL}/1", json={"category_id": dining}).json()
    assert (body["category"]["id"], body["category_source"]) == (dining, "manual")
    body = client.patch(f"{URL}/1", json={"notes": " lunch ", "excluded": True}).json()
    assert (body["category"]["id"], body["notes"], body["excluded"]) == (dining, "lunch", True)
    body = client.patch(f"{URL}/1", json={"category_id": None}).json()
    assert (body["category"]["id"], body["category_source"]) == (gas, "plaid")
    assert body["notes"] == "lunch"


@pytest.mark.parametrize(
    "body", [{"notes": None}, {"excluded": None}, {"amount": "1"}, {"notes": "\x00"}]
)
def test_invalid_edits_are_rejected(client: TestClient, db: Session, body: dict[str, Any]) -> None:
    make_transaction(db, make_account(db), "-5")
    db.commit()
    assert client.patch(f"{URL}/1", json=body).status_code == 422


def test_unknown_category_is_rejected(client: TestClient, db: Session) -> None:
    make_transaction(db, make_account(db), "-5")
    db.commit()
    assert client.patch(f"{URL}/1", json={"category_id": 99}).status_code == 404


def test_splits_can_be_set_replaced_and_removed(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"].id
    make_transaction(db, make_account(db), "-100")
    db.commit()

    def put(*amounts: str) -> Any:
        splits = [{"category_id": dining, "amount": amount} for amount in amounts]
        return client.put(f"{URL}/1/splits", json={"splits": splits})

    assert [split["amount"] for split in put("-60", "-40").json()["splits"]] == ["-60.00", "-40.00"]
    assert put("-60", "-39").status_code == 400
    put("-70", "-30")
    listed = client.get(URL).json()["items"][0]["splits"]
    assert [(split["amount"], split["category"]["name"]) for split in listed] == [
        ("-70.00", "Dining"),
        ("-30.00", "Dining"),
    ]
    assert put().json()["splits"] == []


def test_loan_rows_cannot_be_recategorized_or_split(client: TestClient, db: Session) -> None:
    dining = seed_categories(db)["Dining"].id
    make_transaction(db, make_account(db, type=AccountType.LOAN), "100", rule_category_id=dining)
    db.commit()
    parts = [{"amount": "60"}, {"amount": "40"}]
    assert client.patch(f"{URL}/1", json={"category_id": dining}).status_code == 400
    assert client.put(f"{URL}/1/splits", json={"splits": parts}).status_code == 400
    body = client.patch(f"{URL}/1", json={"notes": "ok", "reviewed": True}).json()
    assert (body["on_loan"], body["category"], body["reviewed"]) == (True, None, True)


def test_bulk_review_counts_only_visible_waiting_rows(client: TestClient, db: Session) -> None:
    account = make_account(db)
    for _ in range(3):
        make_transaction(db, account, "-1")
    make_transaction(db, account, "-1", reviewed_at=utc_now())
    make_transaction(db, account, "-1", removed_at=func.now())
    db.commit()
    assert client.get(f"{URL}/review-count").json() == {"count": 3}
    result = client.post(f"{URL}/review", json={"ids": [1, 2, 4, 5, 99]}).json()
    assert result == {"reviewed": 2, "remaining": 1}
    assert client.patch(f"{URL}/1", json={"reviewed": False}).json()["reviewed"] is False
    assert client.get(f"{URL}/review-count").json() == {"count": 2}


def test_impossible_page_cursor_is_a_clear_error(client: TestClient) -> None:
    response = client.get("/api/transactions", params={"cursor": f"2026-12-01_{10**30}"})
    assert response.status_code == 400


def test_filter_by_recurring_series(client: TestClient, db: Session) -> None:
    account = make_account(db)
    series = RecurringSeries(
        merchant_key="gym",
        merchant="Gym",
        cadence=Cadence.MONTHLY,
        expected_amount=Decimal(-30),
        last_date=date(2026, 12, 5),
        next_date=date(2027, 1, 5),
        confidence=1,
        status=SeriesStatus.ACTIVE,
    )
    db.add(series)
    db.flush()
    linked = make_transaction(db, account, "-30", recurring_series_id=series.id)
    make_transaction(db, account, "-30")
    db.commit()
    assert ids(client, recurring_series_id=series.id) == [linked.id]


def test_summary_counts_every_match_but_adds_only_what_counts(
    client: TestClient, db: Session
) -> None:
    categories = seed_categories(db)
    dining, gas = categories["Dining"], categories["Gas"]
    account = make_account(db)
    make_transaction(db, account, "-30", user_category_id=dining.id)
    make_transaction(db, account, "10", user_category_id=dining.id)
    make_transaction(db, account, "-99", user_category_id=dining.id, excluded=True)
    make_transaction(db, account, "2000", user_category_id=categories["Paycheck"].id)
    split = make_transaction(db, account, "-50")
    split.splits = [
        TransactionSplit(category_id=dining.id, amount=Decimal(-20)),
        TransactionSplit(category_id=gas.id, amount=Decimal(-30)),
    ]
    make_transaction(db, make_account(db, type=AccountType.LOAN), "500")
    db.commit()

    def summary(**query: Any) -> dict[str, Any]:
        return client.get("/api/transactions/summary", params=query).json()  # type: ignore[no-any-return]

    assert summary() == {"count": 6, "spending": "70.00", "income": "2000.00"}
    assert summary(category_id=dining.id) == {"count": 4, "spending": "40.00", "income": "0.00"}
    assert summary(uncategorized=True) == {"count": 0, "spending": "0.00", "income": "0.00"}


def test_search_finds_amounts_in_either_direction(client: TestClient, db: Session) -> None:
    account = make_account(db)
    make_transaction(db, account, "-42.50")
    make_transaction(db, account, "42.50")
    make_transaction(db, account, "-1200")
    make_transaction(db, account, "-1", description="Order 42.50")
    make_transaction(db, account, "-42")
    db.commit()
    assert ids(client, search="42.50") == [4, 2, 1]
    assert ids(client, search="$42.5") == ids(client, search="-42.5") == [2, 1]
    assert ids(client, search="1,200") == [3]
    assert ids(client, search="42") == [5, 4]
    assert ids(client, search="42.505") == []
    assert client.get(f"{URL}/summary", params={"search": "1,200"}).json()["count"] == 1


def test_bulk_review_can_be_undone_in_one_request(client: TestClient, db: Session) -> None:
    account = make_account(db)
    for _ in range(3):
        make_transaction(db, account, "-1", reviewed_at=utc_now())
    make_transaction(db, account, "-1")
    db.commit()
    result = client.post(f"{URL}/review", json={"ids": [1, 2, 4], "reviewed": False}).json()
    assert result == {"reviewed": 2, "remaining": 3}
    assert ids(client, reviewed=True) == [3]


def test_everything_before_a_date_can_be_reviewed(client: TestClient, db: Session) -> None:
    account = make_account(db)
    for day in (29, 30):
        make_transaction(db, account, "-1", date(2026, 11, day))
    make_transaction(db, account, "-1", date(2026, 12, 1))
    make_transaction(db, make_account(db, hidden=True), "-1", date(2026, 11, 1))
    db.commit()
    result = client.post(f"{URL}/review", json={"before": "2026-12-01"}).json()
    assert result == {"reviewed": 2, "remaining": 1}
    assert ids(client, reviewed=False) == [3]


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"reviewed": True},
        {"ids": []},
        {"ids": [1], "before": "2026-12-01"},
        {"before": "2026-12-01", "reviewed": False},
    ],
)
def test_unclear_reviews_are_rejected(client: TestClient, body: dict[str, Any]) -> None:
    response = client.post(f"{URL}/review", json=body)
    assert response.status_code == 422
    assert not response.json()["detail"][0]["msg"].startswith("Value error")


@pytest.mark.parametrize("account_type", AccountType)
def test_python_and_sql_agree_on_the_displayed_category(
    db: Session, account_type: AccountType
) -> None:
    categories = seed_categories(db)
    account = make_account(db, type=account_type)
    names = {"user_category_id": "Gas", "rule_category_id": "Dining", "plaid_category_id": "Rent"}
    for chosen in product([True, False], repeat=3):
        values = {
            column: categories[name].id
            for (column, name), use in zip(names.items(), chosen, strict=True)
            if use
        }
        make_transaction(db, account, "-1", **values)
    rows = db.execute(select(Transaction, displayed_category_id()).join(Account)).all()
    assert len(rows) == 8
    for transaction, from_sql in rows:
        from_python, source = displayed_category(transaction)
        assert from_python == from_sql
        assert (source == CategorySource.NONE) == (from_sql is None)


def test_one_transaction_can_be_read(client: TestClient, db: Session) -> None:
    make_transaction(db, make_account(db), "-5")
    db.commit()
    assert client.get(f"{URL}/1").json() == client.get(URL).json()["items"][0]
    assert client.get(f"{URL}/2").status_code == 404


def test_splits_need_known_categories_and_a_visible_transaction(
    client: TestClient, db: Session
) -> None:
    make_transaction(db, make_account(db), "-5")
    db.commit()
    parts = [{"amount": "-2", "category_id": 999}, {"amount": "-3"}]
    assert client.put(f"{URL}/1/splits", json={"splits": parts}).status_code == 404
    assert client.put(f"{URL}/2/splits", json={"splits": []}).status_code == 404


def test_an_amount_range_can_ignore_the_direction(client: TestClient, db: Session) -> None:
    account = make_account(db)
    out, back = make_transaction(db, account, "-20"), make_transaction(db, account, "25")
    make_transaction(db, account, "-90")
    db.commit()
    found = ids(client, amount_min="10", amount_max="50", either_direction=True)
    assert sorted(found) == [out.id, back.id]
