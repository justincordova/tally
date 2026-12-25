from threading import Event, Thread, Timer
from typing import Any

import pytest
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session

from tally.models import Category
from tally.models.enums import AccountType
from tally.services import locks
from tally.services.default_categories import seed_categories
from tally.services.locks import sync_lock

URL = "/api/rules"


@pytest.fixture
def categories(db: Session) -> dict[str, Category]:
    created = seed_categories(db)
    db.commit()
    return created


def rule_body(category: Category, value: str = "market") -> dict[str, Any]:
    return {"field": "merchant", "match": "contains", "value": value, "category_id": category.id}


def shown_categories(client: TestClient) -> list[tuple[str | None, str]]:
    items = client.get("/api/transactions").json()["items"]
    return [
        (item["category"] and item["category"]["name"], item["category_source"])
        for item in reversed(items)
    ]


def test_rule_changes_recategorize_but_keep_manual_choices(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    account = make_account(db)
    make_transaction(db, account, "-1", merchant="Corner Market")
    make_transaction(
        db, account, "-1", merchant="Corner Market", user_category_id=categories["Gas"].id
    )
    db.commit()

    response = client.post(URL, json=rule_body(categories["Groceries"]))
    assert response.status_code == 201
    # The transaction with its own category doesn't count as changed.
    assert response.json() == {
        "id": 1,
        "position": 1,
        "changed": 1,
        **rule_body(categories["Groceries"]),
    }
    assert shown_categories(client) == [("Groceries", "rule"), ("Gas", "manual")]

    changed = client.patch(f"{URL}/1", json={"category_id": categories["Shopping"].id}).json()
    assert changed["changed"] == 1
    assert shown_categories(client) == [("Shopping", "rule"), ("Gas", "manual")]

    client.patch(f"{URL}/1", json={"match": "equals"})
    assert shown_categories(client) == [(None, "none"), ("Gas", "manual")]

    assert client.patch(f"{URL}/1", json={"value": "corner market"}).json()["changed"] == 1
    assert client.delete(f"{URL}/1").status_code == 204
    assert client.get(URL).json() == []
    assert shown_categories(client) == [(None, "none"), ("Gas", "manual")]


def test_reordering_changes_which_rule_wins(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    make_transaction(db, make_account(db), "-1", merchant="Corner Market")
    db.commit()
    client.post(URL, json=rule_body(categories["Groceries"]))
    client.post(URL, json=rule_body(categories["Shopping"], "corner"))
    assert shown_categories(client) == [("Groceries", "rule")]

    reordered = client.put(f"{URL}/order", json={"ids": [2, 1]}).json()
    assert [(rule["id"], rule["position"]) for rule in reordered] == [(2, 1), (1, 2)]
    assert shown_categories(client) == [("Shopping", "rule")]


def test_a_rule_can_go_ahead_of_the_others(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    make_transaction(db, make_account(db), "-1", merchant="Corner Market")
    db.commit()
    client.post(URL, json=rule_body(categories["Groceries"]))
    exact = rule_body(categories["Shopping"], "corner market") | {"match": "equals"}
    assert client.post(URL, json=exact | {"first": True}).json()["position"] == 1
    assert shown_categories(client) == [("Shopping", "rule")]

    client.put(f"{URL}/order", json={"ids": [1, 2]})
    assert shown_categories(client) == [("Groceries", "rule")]
    client.patch(f"{URL}/2", json={"category_id": categories["Gas"].id, "first": True})
    assert shown_categories(client) == [("Gas", "rule")]
    assert [rule["id"] for rule in client.get(URL).json()] == [2, 1]


@pytest.mark.parametrize("ids", [[1], [1, 1], [1, 2, 3], []])
def test_order_must_list_every_rule_once(
    client: TestClient, categories: dict[str, Category], ids: list[int]
) -> None:
    for _ in range(2):
        client.post(URL, json=rule_body(categories["Groceries"]))
    assert client.put(f"{URL}/order", json={"ids": ids}).status_code == 409


def test_preview_counts_visible_matches_without_saving(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    for account in (
        make_account(db),
        make_account(db, hidden=True),
        make_account(db, type=AccountType.LOAN),
    ):
        make_transaction(db, account, "-1", merchant="Corner Market")
        make_transaction(db, account, "-1", merchant="Cafe")
    db.commit()
    body = {"field": "merchant", "match": "starts_with", "value": "CORNER"}
    assert client.post(f"{URL}/preview", json=body).json() == {"matches": 1}
    assert client.get(URL).json() == []


def test_invalid_rules_are_rejected(client: TestClient, categories: dict[str, Category]) -> None:
    assert client.post(URL, json=rule_body(categories["Gas"], "  ")).status_code == 422
    unknown = {**rule_body(categories["Gas"]), "category_id": 999}
    assert client.post(URL, json=unknown).status_code == 404
    assert client.patch(f"{URL}/9", json={"value": "x"}).status_code == 404


def test_rules_cannot_change_during_a_sync(
    client: TestClient, categories: dict[str, Category], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(locks, "EDIT_WAIT_MS", 50)
    with sync_lock(1):
        assert client.post(URL, json=rule_body(categories["Gas"])).status_code == 409
    assert client.get(URL).json() == []


def test_a_rule_waits_for_a_short_job_to_finish(
    client: TestClient, categories: dict[str, Category]
) -> None:
    held, release = Event(), Event()

    def short_job() -> None:
        with sync_lock(1):
            held.set()
            release.wait(5)

    job = Thread(target=short_job)
    job.start()
    held.wait(5)
    Timer(0.3, release.set).start()
    assert client.post(URL, json=rule_body(categories["Gas"])).status_code == 201
    job.join()


def test_a_rule_can_match_the_original_description(
    client: TestClient, db: Session, categories: dict[str, Category]
) -> None:
    make_transaction(db, make_account(db), "-1", merchant="Corner", description="POS MARKET 12")
    db.commit()
    client.post(URL, json=rule_body(categories["Gas"]))
    assert shown_categories(client) == [(None, "none")]
    client.patch(f"{URL}/1", json={"field": "description"})
    assert shown_categories(client) == [("Gas", "rule")]
