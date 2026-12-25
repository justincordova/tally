from datetime import date
from decimal import Decimal

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tally.models import Budget, Category, CategoryRule, PlaidCategoryMap, TransactionSplit
from tally.models.enums import RuleField, RuleMatch
from tally.services import locks
from tally.services.categorize import recategorize_all
from tally.services.default_categories import seed_categories
from tally.services.locks import sync_lock

URL = "/api/categories"
DECEMBER = date(2026, 12, 1)


@pytest.fixture
def categories(db: Session) -> dict[str, Category]:
    created = seed_categories(db)
    db.commit()
    return created


def add_budget(db: Session, category: Category, amount: str) -> None:
    db.add(Budget(category_id=category.id, month=DECEMBER, amount=Decimal(amount)))
    db.commit()


def test_create_and_list(client: TestClient) -> None:
    response = client.post(URL, json={"name": " Pets ", "group": "Home", "kind": "expense"})
    assert response.status_code == 201
    assert response.json() == {
        "id": 1,
        "name": "Pets",
        "group": "Home",
        "icon": "tag",
        "kind": "expense",
        "rollover_from": None,
    }
    assert client.get(URL).json() == [response.json()]


def test_names_are_unique_ignoring_case(
    client: TestClient, categories: dict[str, Category]
) -> None:
    body = {"name": "dining", "group": "Food", "kind": "expense"}
    assert client.post(URL, json=body).status_code == 409
    dining = f"{URL}/{categories['Dining'].id}"
    assert client.patch(dining, json={"name": "Coffee"}).status_code == 409
    assert client.patch(dining, json={"name": "DINING"}).json()["name"] == "DINING"


def test_rollover_starts_this_month_and_clears(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    dining = categories["Dining"]
    url = f"{URL}/{dining.id}"
    assert client.patch(url, json={"rollover": True}).json()["rollover_from"] == "2026-12-01"
    assert client.patch(url, json={"rollover": False}).json()["rollover_from"] is None
    dining.rollover_from = date(2026, 3, 1)
    db.add(dining)
    db.commit()
    kept = client.patch(url, json={"rollover": True, "icon": "pizza"}).json()
    assert (kept["rollover_from"], kept["icon"]) == ("2026-03-01", "pizza")


def test_only_expense_categories_roll_over(
    client: TestClient, categories: dict[str, Category]
) -> None:
    income = {"name": "Windfall", "group": "Income", "kind": "income", "rollover": True}
    assert client.post(URL, json=income).status_code == 400
    paycheck = f"{URL}/{categories['Paycheck'].id}"
    assert client.patch(paycheck, json={"rollover": True}).status_code == 400
    dining = f"{URL}/{categories['Dining'].id}"
    client.patch(dining, json={"rollover": True})
    assert client.patch(dining, json={"kind": "income"}).status_code == 400
    changed = client.patch(dining, json={"kind": "income", "rollover": False}).json()
    assert (changed["kind"], changed["rollover_from"]) == ("income", None)


def test_budgeted_category_must_stay_an_expense(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    add_budget(db, categories["Dining"], "400")
    url = f"{URL}/{categories['Dining'].id}"
    assert client.patch(url, json={"kind": "transfer"}).status_code == 409
    assert client.patch(url, json={"kind": "expense"}).status_code == 200


def test_unused_category_is_deleted_with_its_budgets(client: TestClient, db: Session) -> None:
    pets = Category(name="Pets", group="Home", kind="expense")
    db.add(pets)
    db.flush()
    add_budget(db, pets, "50")
    assert client.delete(f"{URL}/{pets.id}").status_code == 204
    assert client.get(URL).json() == []
    assert db.scalar(select(func.count()).select_from(Budget)) == 0


def test_category_in_use_needs_a_valid_replacement(
    client: TestClient, categories: dict[str, Category]
) -> None:
    coffee = categories["Coffee"].id
    url = f"{URL}/{coffee}"
    assert client.delete(url).status_code == 409
    assert client.delete(url, params={"replacement_id": coffee}).status_code == 400
    assert client.delete(url, params={"replacement_id": 999}).status_code == 404
    assert coffee in [category["id"] for category in client.get(URL).json()]


def test_replacement_takes_over_everything_but_the_budget(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    coffee, dining = categories["Coffee"], categories["Dining"]
    account = make_account(db)
    manual = make_transaction(db, account, "-1", user_category_id=coffee.id)
    automatic = make_transaction(
        db, account, "-2", merchant="Cafe", plaid_category="FOOD_AND_DRINK_COFFEE"
    )
    removed = make_transaction(db, account, "-3", user_category_id=coffee.id, removed_at=func.now())
    split = make_transaction(db, account, "-4")
    split.splits = [
        TransactionSplit(category_id=coffee.id, amount=Decimal("-3")),
        TransactionSplit(amount=Decimal("-1")),
    ]
    rule = CategoryRule(
        position=1,
        field=RuleField.MERCHANT,
        match=RuleMatch.EQUALS,
        value="cafe",
        category_id=coffee.id,
    )
    db.add(rule)
    db.flush()
    recategorize_all(db)
    add_budget(db, coffee, "40")
    add_budget(db, dining, "300")

    response = client.delete(f"{URL}/{coffee.id}", params={"replacement_id": dining.id})
    assert response.status_code == 204

    db.expire_all()
    assert manual.user_category_id == removed.user_category_id == dining.id
    assert automatic.rule_category_id == automatic.plaid_category_id == dining.id
    assert [part.category_id for part in split.splits] == [dining.id, None]
    assert rule.category_id == dining.id
    mapped = db.get(PlaidCategoryMap, (1, "FOOD_AND_DRINK_COFFEE"))
    assert mapped is not None and mapped.category_id == dining.id
    budgets = db.scalars(select(Budget)).all()
    assert [(row.category_id, row.amount) for row in budgets] == [(dining.id, Decimal("300.00"))]


def test_delete_does_not_wait_forever_for_a_sync(
    client: TestClient, categories: dict[str, Category], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(locks, "EDIT_WAIT_MS", 50)
    with sync_lock(1):
        response = client.delete(
            f"{URL}/{categories['Coffee'].id}",
            params={"replacement_id": categories["Dining"].id},
        )
    assert response.status_code == 409


def test_category_with_only_empty_budgets_can_change_kind(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    dining = categories["Dining"]
    url = f"{URL}/{dining.id}"
    add_budget(db, dining, "400")
    refused = client.patch(url, json={"kind": "transfer"})
    assert "Make a new category" in refused.json()["detail"]
    client.put(f"/api/budgets/{dining.id}", json={"month": "2026-12", "amount": None})
    assert client.patch(url, json={"kind": "transfer"}).json()["kind"] == "transfer"


def test_unknown_category_is_not_found(client: TestClient) -> None:
    assert client.patch(f"{URL}/9", json={"name": "x"}).status_code == 404
    assert client.delete(f"{URL}/9").status_code == 404
