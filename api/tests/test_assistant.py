import json
from collections.abc import Callable, Iterator, Sequence
from dataclasses import replace
from datetime import date
from io import StringIO
from typing import Any

import httpx2
import pytest
from anthropic import APIConnectionError, APIStatusError, AuthenticationError
from cryptography.fernet import Fernet
from factories import make_account, make_transaction
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from tally.assistant import openai_sdk, sdk
from tally.assistant.client import AssistantError, Reply, ToolCall
from tally.assistant.providers import Connection, get_client
from tally.assistant.settings import Access
from tally.assistant.tools import TOOLS, Context, allowed_tools, definitions
from tally.config import get_settings
from tally.errors import TallyError
from tally.models import (
    AssistantAccount,
    Budget,
    Category,
    CategoryRule,
    Transaction,
    TransactionSplit,
)
from tally.models.enums import AccountType, AssistantProvider
from tally.routes.assistant import get_client_factory
from tally.security import encrypt
from tally.services.default_categories import seed_categories

TODAY = date(2026, 12, 23)
KEY = "sk-ant-test-key"


class FakeModel:
    """Plays back scripted turns and records what it was sent."""

    def __init__(self) -> None:
        self.turns: list[list[str | Reply]] = []
        self.requests: list[dict[str, Any]] = []
        self.rejects_key = False
        self.models = ["model-a", "model-b"]
        self.connections: list[Connection] = []

    def connect(self, connection: Connection) -> FakeModel:
        self.connections.append(connection)
        return self

    def list_models(self) -> list[str]:
        return self.models

    def says(self, *parts: str, stop_reason: str = "end_turn") -> None:
        self.turns.append([*parts, Reply("said", [], stop_reason)])

    def calls(self, name: str, **values: Any) -> None:
        self.turns.append([Reply("called", [ToolCall("call-1", name, values)], "tool_use")])

    def check_key(self) -> None:
        if self.rejects_key:
            raise AssistantError("Anthropic didn't accept your API key.")

    def stream(
        self,
        model: str,
        system: str,
        tools: Sequence[dict[str, Any]],
        messages: Sequence[dict[str, Any]],
    ) -> Iterator[str | Reply]:
        self.requests.append(
            {"model": model, "system": system, "tools": tools, "messages": list(messages)}
        )
        yield from self.turns.pop(0)

    def tool_result(self) -> Any:
        """What the last request told the model about its tool call."""
        return self.requests[-1]["messages"][-1]["content"][0]


@pytest.fixture
def model(client: TestClient) -> FakeModel:
    fake = FakeModel()
    client.app.dependency_overrides[get_client_factory] = lambda: fake.connect  # type: ignore[attr-defined]
    return fake


@pytest.fixture
def servers(client: TestClient) -> None:
    allowed = "http://localhost:11434/v1, http://one/v1/,http://two/v1"
    settings = get_settings().model_copy(update={"assistant_servers": allowed})
    client.app.dependency_overrides[get_settings] = lambda: settings  # type: ignore[attr-defined]


@pytest.fixture
def ready(client: TestClient, model: FakeModel) -> FakeModel:
    assert (
        client.patch("/api/assistant/accounts/anthropic", json={"api_key": KEY}).status_code == 200
    )
    return model


def ask(client: TestClient, message: str = "Hi") -> list[dict[str, Any]]:
    response = client.post(
        "/api/assistant/chat", json={"messages": [{"role": "user", "text": message}]}
    )
    assert response.status_code == 200, response.text
    return [json.loads(line) for line in response.text.splitlines()]


def account_of(settings: dict[str, Any], provider: str) -> dict[str, Any]:
    return next(row for row in settings["accounts"] if row["provider"] == provider)


def run(db: Session, name: str, **values: Any) -> Any:
    tool = TOOLS[name]
    return tool.run(Context(db, TODAY, Access()), tool.input.model_validate(values))


def test_settings_never_return_the_key(client: TestClient, ready: FakeModel, db: Session) -> None:
    response = client.get("/api/assistant/settings")
    assert account_of(response.json(), "anthropic")["has_key"] is True
    assert KEY not in response.text
    saved = db.scalar(select(AssistantAccount))
    assert saved is not None and saved.encrypted_api_key is not None
    assert KEY not in saved.encrypted_api_key


def test_rejected_key_is_not_saved(client: TestClient, model: FakeModel) -> None:
    model.rejects_key = True
    response = client.patch("/api/assistant/accounts/anthropic", json={"api_key": KEY})
    assert (response.status_code, response.json()["detail"]) == (
        400,
        "Anthropic didn't accept your API key.",
    )
    assert client.get("/api/assistant/settings").json()["ready"] is False


def test_key_can_be_removed_without_losing_other_settings(
    client: TestClient, ready: FakeModel
) -> None:
    client.patch("/api/assistant/settings", json={"can_read_bills": False})
    removed = client.patch("/api/assistant/accounts/anthropic", json={"api_key": None}).json()
    assert (removed["ready"], removed["can_read_bills"]) == (False, False)
    response = client.post(
        "/api/assistant/chat", json={"messages": [{"role": "user", "text": "Hi"}]}
    )
    assert response.status_code == 400


def test_each_provider_keeps_its_own_key_and_model(client: TestClient, ready: FakeModel) -> None:
    openai = "/api/assistant/accounts/openai"
    client.patch(openai, json={"api_key": "sk-openai-key"})
    switched = client.patch("/api/assistant/settings", json={"provider": "openai"}).json()
    assert (switched["ready"], account_of(switched, "openai")["model"]) == (False, None)
    assert client.get(f"{openai}/models").json() == ["model-a", "model-b"]
    assert client.patch(openai, json={"model": "model-b"}).json()["ready"] is True

    ready.says("Hi")
    ask(client)
    assert (ready.connections[-1].provider, ready.connections[-1].api_key) == (
        "openai",
        "sk-openai-key",
    )
    assert ready.requests[-1]["model"] == "model-b"

    client.patch("/api/assistant/settings", json={"provider": "anthropic"})
    ready.says("Hi")
    ask(client)
    assert ready.connections[-1].api_key == KEY


def test_custom_server_needs_an_address_but_no_key(
    client: TestClient, model: FakeModel, servers: None
) -> None:
    custom = "/api/assistant/accounts/custom"
    model.models = ["llama"]
    client.patch("/api/assistant/settings", json={"provider": "custom"})
    saved = client.patch(custom, json={"base_url": " http://localhost:11434/v1/ "}).json()
    assert saved["ready"] is True
    assert account_of(saved, "custom") == {
        "provider": "custom",
        "connected": True,
        "has_key": False,
        "base_url": "http://localhost:11434/v1",
        "model": "llama",
    }


def test_a_key_is_never_sent_to_a_new_address(
    client: TestClient, model: FakeModel, servers: None
) -> None:
    custom = "/api/assistant/accounts/custom"
    client.patch(custom, json={"base_url": "http://one/v1", "api_key": "secret-key-1"})
    client.patch(custom, json={"model": "model-a"})
    moved = client.patch(custom, json={"base_url": "http://two/v1"}).json()
    assert model.connections[-1] == Connection(AssistantProvider.CUSTOM, None, "http://two/v1")
    account = account_of(moved, "custom")
    assert (account["has_key"], account["model"]) == (False, None)


@pytest.mark.parametrize(
    ("provider", "url"),
    [
        ("custom", "http://localhost:11434/v1/admin"),
        ("custom", "http://localhost:11434@evil/v1"),
        ("custom", "http://postgres:5432"),
        ("custom", ""),
        ("openai", "http://localhost:11434/v1"),
    ],
)
def test_only_listed_servers_can_be_used(
    client: TestClient, model: FakeModel, servers: None, provider: str, url: str
) -> None:
    response = client.patch(f"/api/assistant/accounts/{provider}", json={"base_url": url})
    assert response.status_code == 400
    assert model.connections == []


def test_a_server_taken_off_the_list_is_no_longer_called(
    client: TestClient, model: FakeModel, servers: None
) -> None:
    custom = "/api/assistant/accounts/custom"
    model.models = ["llama"]
    assert client.patch(custom, json={"base_url": "http://one/v1"}).status_code == 200
    client.app.dependency_overrides.pop(get_settings)  # type: ignore[attr-defined]
    saved = client.get("/api/assistant/settings").json()
    assert saved["custom_servers"] == []
    assert account_of(saved, "custom")["connected"] is False
    assert client.get(f"{custom}/models").status_code == 400


def test_models_need_a_connected_provider(client: TestClient, model: FakeModel) -> None:
    assert client.get("/api/assistant/accounts/gemini/models").status_code == 400


def test_chat_needs_a_login(anonymous: TestClient) -> None:
    body = {"messages": [{"role": "user", "text": "Hi"}]}
    assert anonymous.post("/api/assistant/chat", json=body).status_code == 401


def test_answer_streams_text_and_tool_labels(client: TestClient, ready: FakeModel) -> None:
    ready.calls("list_categories")
    ready.says("You have ", "none.")
    assert ask(client) == [
        {"type": "tool", "label": "Looking up your categories"},
        {"type": "text", "text": "You have "},
        {"type": "text", "text": "none."},
        {"type": "done"},
    ]
    assert ready.requests[1]["messages"][1] == {"role": "assistant", "content": "called"}
    assert ready.tool_result()["content"] == "[]"


def test_areas_that_are_off_are_not_offered_or_run(client: TestClient, ready: FakeModel) -> None:
    client.patch("/api/assistant/settings", json={"can_read_accounts": False})
    ready.calls("read_accounts")
    ready.says("I can't see that.")
    ask(client)
    offered = {tool["name"] for tool in ready.requests[0]["tools"]}
    assert "read_accounts" not in offered
    assert "read_budgets" in offered
    assert "turned off your access to: accounts" in ready.requests[0]["system"]
    assert ready.tool_result()["is_error"] is True


def test_every_area_closes_all_of_its_tools() -> None:
    closed = Access(transactions=False, budgets=False, accounts=False, bills=False)
    assert set(allowed_tools(closed)) == {"list_categories"}
    assert len(definitions(allowed_tools(Access()))) == len(TOOLS)


def test_bad_tool_input_goes_back_to_the_model(client: TestClient, ready: FakeModel) -> None:
    ready.calls("read_budgets", month="December")
    ready.says("Sorry.")
    assert ask(client)[-1] == {"type": "done"}
    assert ready.tool_result()["is_error"] is True


def test_endless_tool_calls_stop(client: TestClient, ready: FakeModel) -> None:
    for _ in range(20):
        ready.calls("list_categories")
    assert ask(client)[-1]["type"] == "error"


@pytest.mark.parametrize("reason", ["refusal", "max_tokens"])
def test_unfinished_answers_end_with_an_error(
    client: TestClient, ready: FakeModel, reason: str
) -> None:
    ready.says("Well", stop_reason=reason)
    assert ask(client)[-1]["type"] == "error"


def test_suggestions_change_nothing(client: TestClient, ready: FakeModel, db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    row = make_transaction(db, make_account(db), "-20", merchant="Cafe")
    db.commit()
    ready.calls("suggest_budget", category_id=dining.id, amount="300.00")
    ready.calls("suggest_category", transaction_id=row.id, category_id=dining.id)
    ready.calls("suggest_rule", value="Cafe", category_id=dining.id)
    ready.says("Here you go.")
    proposals = [event["proposal"] for event in ask(client) if event["type"] == "proposal"]
    assert proposals == [
        {
            "kind": "budget",
            "category_id": dining.id,
            "category": "Dining",
            "month": "2026-12",
            "amount": "300.00",
            "previous_amount": None,
        },
        {
            "kind": "category",
            "transaction_id": row.id,
            "merchant": "Cafe",
            "date": "2026-12-01",
            "amount": "-20.00",
            "category_id": dining.id,
            "category": "Dining",
            "previous_category": None,
            "currency": "USD",
        },
        {
            "kind": "rule",
            "field": "merchant",
            "match": "contains",
            "value": "Cafe",
            "category_id": dining.id,
            "category": "Dining",
            "matches": 1,
        },
    ]
    db.expire_all()
    assert row.user_category_id is None
    assert db.scalar(select(Budget)) is None
    assert db.scalar(select(CategoryRule)) is None


def test_no_tool_writes_to_the_database(db: Session) -> None:
    categories = seed_categories(db)
    row = make_transaction(db, make_account(db), "-20", merchant="Cafe")
    db.commit()
    db.execute(text("SET TRANSACTION READ ONLY"))
    inputs: dict[str, dict[str, Any]] = {
        "read_totals": {"date_from": TODAY, "date_to": TODAY, "group_by": "month"},
        "suggest_budget": {"category_id": categories["Dining"].id, "amount": "5"},
        "suggest_category": {"transaction_id": row.id, "category_id": categories["Dining"].id},
        "suggest_rule": {"value": "x", "category_id": categories["Dining"].id},
    }
    for name in TOOLS:
        run(db, name, **inputs.get(name, {}))


def test_totals_leave_out_transfers_hidden_accounts_and_exclusions(db: Session) -> None:
    categories: dict[str, Category] = seed_categories(db)
    account = make_account(db)
    dining, transfer = categories["Dining"].id, categories["Transfer"].id
    make_transaction(db, account, "-30", date(2026, 11, 3), merchant="A", user_category_id=dining)
    make_transaction(db, account, "-10", date(2026, 12, 3), merchant="A", user_category_id=dining)
    make_transaction(db, account, "-5", date(2026, 12, 4), merchant="B")
    make_transaction(db, account, "-99", user_category_id=transfer)
    make_transaction(db, account, "-99", excluded=True)
    make_transaction(db, make_account(db, hidden=True), "-99")
    make_transaction(db, make_account(db, type=AccountType.LOAN), "-99")
    span = {"date_from": date(2026, 11, 1), "date_to": date(2026, 12, 31)}
    result = run(db, "read_totals", **span, group_by="category")
    assert (result["total"], result["average_per_month"]) == ("45.00", None)
    assert result["groups"] == [
        {"name": "Dining", "total": "40.00", "transactions": 2},
        {"name": "Uncategorized", "total": "5.00", "transactions": 1},
    ]
    months = run(db, "read_totals", **span, group_by="month", category_id=dining)
    assert [row["name"] for row in months["groups"]] == ["2026-12", "2026-11"]
    assert run(db, "read_totals", **span, group_by="merchant", search="b")["total"] == "5.00"


def test_account_balances_leave_out_hidden_ones(db: Session) -> None:
    make_account(db, name="Checking", current_balance=100)
    make_account(db, name="Secret", hidden=True)
    assert [row["name"] for row in run(db, "read_accounts")["accounts"]] == ["Checking"]


def test_impossible_suggestions_are_explained(db: Session) -> None:
    categories = seed_categories(db)
    loan = make_account(db, type=AccountType.LOAN)
    payment: Transaction = make_transaction(db, loan, "50")
    income = (
        categories["Paycheck"].id
        if "Paycheck" in categories
        else next(row.id for row in categories.values() if row.kind == "income")
    )
    attempts: list[Callable[[], Any]] = [
        lambda: run(db, "suggest_budget", category_id=income, amount="5"),
        lambda: run(db, "suggest_budget", category_id=999, amount="5"),
        lambda: run(db, "suggest_budget", category_id=categories["Dining"].id, amount="-5"),
        lambda: run(
            db, "suggest_category", transaction_id=payment.id, category_id=categories["Dining"].id
        ),
    ]
    for attempt in attempts:
        with pytest.raises(TallyError):
            attempt()


def test_provider_errors_become_plain_sentences() -> None:
    request = httpx2.Request("GET", "https://api.anthropic.com")
    denied = AuthenticationError("no", response=httpx2.Response(401, request=request), body=None)
    for error, words in ((denied, "API key"), (APIConnectionError(request=request), "reached")):
        with pytest.raises(AssistantError, match=words), sdk.readable_errors():
            raise error


def test_average_needs_whole_months_that_have_ended(db: Session) -> None:
    make_transaction(db, make_account(db), "-60", date(2026, 10, 3))

    def average(start: date, end: date) -> Any:
        return run(db, "read_totals", date_from=start, date_to=end, group_by="month")[
            "average_per_month"
        ]

    assert average(date(2026, 10, 1), date(2026, 11, 30)) == "30.00"
    assert average(date(2026, 9, 24), date(2026, 11, 30)) is None
    assert average(date(2026, 10, 1), date(2026, 12, 31)) is None


def test_totals_explain_a_category_of_another_kind(db: Session) -> None:
    categories = seed_categories(db)
    span = {"date_from": TODAY, "date_to": TODAY, "group_by": "month"}
    income = next(row for row in categories.values() if row.kind == "income")
    for category in (categories["Transfer"], income):
        with pytest.raises(TallyError):
            run(db, "read_totals", **span, category_id=category.id)


def test_foreign_amounts_name_their_currency(db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    row = make_transaction(db, make_account(db, currency="EUR"), "-50")
    assert run(db, "search_transactions")["transactions"][0]["currency"] == "EUR"
    assert (
        run(db, "suggest_category", transaction_id=row.id, category_id=dining.id).currency == "EUR"
    )


def test_budgets_hide_other_spending_without_transaction_access(db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    make_transaction(db, make_account(db), "-20", TODAY, user_category_id=dining.id)
    tool = TOOLS["read_budgets"]
    closed = tool.run(Context(db, TODAY, Access(transactions=False)), tool.input())
    assert (closed["categories"], closed["spent_outside_budgets"]) == ([], "not shared")
    assert run(db, "read_budgets")["categories"][0]["name"] == "Dining"


def test_malformed_key_is_not_repeated(client: TestClient, model: FakeModel) -> None:
    response = client.patch(
        "/api/assistant/accounts/anthropic", json={"api_key": "sk-ant-secret part2"}
    )
    assert response.status_code == 400
    assert "secret" not in response.text


def test_failures_during_an_answer_are_named() -> None:
    response = httpx2.Response(200, request=httpx2.Request("POST", "https://api.anthropic.com"))
    for kind, words in (("overloaded_error", "busy"), ("rate_limit_error", "limit")):
        error = APIStatusError("x", response=response, body={"error": {"type": kind}})
        with pytest.raises(AssistantError, match=words), sdk.readable_errors():
            raise error


def test_unexpected_failures_end_with_an_error(
    client: TestClient, model: FakeModel, ready: FakeModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    def broken(*args: Any) -> Iterator[str]:
        yield "Hello"
        raise KeyError("missing")

    monkeypatch.setattr(model, "stream", broken)
    events = ask(client)
    assert [event["type"] for event in events] == ["text", "error"]
    assert "missing" not in events[-1]["message"]


def test_spending_average_survives_the_last_possible_date(db: Session) -> None:
    result = run(db, "read_totals", date_from="2026-01-01", date_to="9999-12-31", group_by="month")
    assert result["average_per_month"] is None


def anthropic_client(reply: Callable[[httpx2.Request], httpx2.Response]) -> sdk.AnthropicClient:
    http = httpx2.Client(transport=httpx2.MockTransport(reply))
    return sdk.AnthropicClient(KEY, http)


def server_events(*events: dict[str, Any]) -> bytes:
    return "".join(
        f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events
    ).encode()


MESSAGE_START = {
    "type": "message_start",
    "message": {
        "id": "m1",
        "type": "message",
        "role": "assistant",
        "model": "m",
        "content": [],
        "stop_reason": None,
        "stop_sequence": None,
        "usage": {"input_tokens": 1, "output_tokens": 1},
    },
}


def block(index: int, start: dict[str, Any], delta: dict[str, Any]) -> list[dict[str, Any]]:
    return [
        {"type": "content_block_start", "index": index, "content_block": start},
        {"type": "content_block_delta", "index": index, "delta": delta},
        {"type": "content_block_stop", "index": index},
    ]


def test_anthropic_streams_text_then_its_tool_calls() -> None:
    body = server_events(
        MESSAGE_START,
        *block(0, {"type": "text", "text": ""}, {"type": "text_delta", "text": "Hi"}),
        *block(
            1,
            {"type": "tool_use", "id": "c1", "name": "read_totals", "input": {}},
            {"type": "input_json_delta", "partial_json": '{"a": 1}'},
        ),
        {
            "type": "message_delta",
            "delta": {"stop_reason": "tool_use", "stop_sequence": None},
            "usage": {"output_tokens": 5},
        },
        {"type": "message_stop"},
    )
    headers = {"content-type": "text/event-stream"}
    client = anthropic_client(lambda _: httpx2.Response(200, content=body, headers=headers))
    text, reply = client.stream("m", "Be brief", [], [{"role": "user", "content": "Hi"}])
    assert text == "Hi"
    assert isinstance(reply, Reply)
    assert (reply.stop_reason, reply.tool_calls) == (
        "tool_use",
        [ToolCall("c1", "read_totals", {"a": 1})],
    )


def test_a_connection_lost_during_an_answer_is_explained() -> None:
    class Dropped(httpx2.SyncByteStream):
        def __iter__(self) -> Iterator[bytes]:
            yield server_events(MESSAGE_START)
            raise httpx2.ReadError("private detail")

    headers = {"content-type": "text/event-stream"}
    client = anthropic_client(lambda _: httpx2.Response(200, stream=Dropped(), headers=headers))
    with pytest.raises(AssistantError, match="can't be reached"):
        list(client.stream("m", "Be brief", [], [{"role": "user", "content": "Hi"}]))


def test_anthropic_lists_models_and_checks_the_key() -> None:
    models = [{"id": "model-a", "type": "model", "display_name": "A", "created_at": "2026-01-01"}]
    page = {"data": models, "has_more": False, "first_id": "model-a", "last_id": "model-a"}
    client = anthropic_client(lambda _: httpx2.Response(200, json=page))
    client.check_key()
    assert client.list_models() == ["model-a"]


@pytest.mark.parametrize(
    ("status", "message", "words"),
    [
        (429, "slow down", "hit its limit"),
        (400, "Your credit balance is too low", "out of credit"),
        (500, "secret detail", r"had a problem \(error 500\)"),
    ],
)
def test_anthropic_refusals_are_explained(status: int, message: str, words: str) -> None:
    body = {"type": "error", "error": {"type": "other", "message": message}}
    with pytest.raises(AssistantError, match=words) as caught:
        anthropic_client(lambda _: httpx2.Response(status, json=body)).check_key()
    assert "secret" not in str(caught.value)


@pytest.mark.parametrize(
    ("provider", "kind"),
    [
        (AssistantProvider.ANTHROPIC, sdk.AnthropicClient),
        (AssistantProvider.OPENAI, openai_sdk.OpenAIClient),
        (AssistantProvider.GEMINI, openai_sdk.GeminiClient),
        (AssistantProvider.OPENROUTER, openai_sdk.OpenRouterClient),
        (AssistantProvider.CUSTOM, openai_sdk.CompatibleClient),
    ],
)
def test_each_provider_has_its_own_client(provider: AssistantProvider, kind: type) -> None:
    assert type(get_client(Connection(provider, KEY, "http://local"))) is kind


def test_a_custom_server_without_an_address_is_explained() -> None:
    with pytest.raises(TallyError, match="address first"):
        get_client(Connection(AssistantProvider.CUSTOM, None))


@pytest.mark.parametrize(
    ("stop", "words"), [("refusal", "can't help"), ("max_tokens", "too long"), (None, "cut off")]
)
def test_unfinished_answers_say_why(
    client: TestClient, ready: FakeModel, stop: str | None, words: str
) -> None:
    if stop:
        ready.says("Hm", stop_reason=stop)
    else:
        ready.turns.append(["Hm"])
    assert words in ask(client)[-1]["message"]


def test_a_database_error_during_an_answer_is_private(
    client: TestClient, ready: FakeModel, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    def broken(context: Context, _: Any) -> None:
        context.db.execute(text("SELECT 'Private Clinic'::integer"))

    tool = replace(TOOLS["list_categories"], run=broken)
    monkeypatch.setitem(TOOLS, "list_categories", tool)
    ready.calls("list_categories")
    assert "database problem" in ask(client)[-1]["message"]
    written = logs.getvalue().replace("SELECT 'Private Clinic'::integer", "")
    assert "The assistant hit a database error" in written
    assert "InvalidTextRepresentation (22P02)" in written
    assert "Private Clinic" not in written


def test_a_key_saved_under_another_secret_has_to_be_entered_again(
    client: TestClient, ready: FakeModel, db: Session
) -> None:
    account = db.scalars(select(AssistantAccount)).one()
    account.encrypted_api_key = encrypt(KEY, SecretStr(Fernet.generate_key().decode()))
    db.commit()
    assert client.get("/api/assistant/settings").json()["ready"] is False


def test_a_provider_that_fails_to_list_models_is_explained(
    client: TestClient, ready: FakeModel, monkeypatch: pytest.MonkeyPatch
) -> None:
    def fail() -> list[str]:
        raise AssistantError("Anthropic is busy right now.")

    monkeypatch.setattr(ready, "list_models", fail)
    response = client.get("/api/assistant/accounts/anthropic/models")
    assert (response.status_code, response.json()["detail"]) == (
        400,
        "Anthropic is busy right now.",
    )


def test_a_chat_has_to_end_with_the_user(client: TestClient, ready: FakeModel) -> None:
    messages = [{"role": "user", "text": "Hi"}, {"role": "assistant", "text": "Hello"}]
    response = client.post("/api/assistant/chat", json={"messages": messages})
    assert response.status_code == 400
    assert ready.requests == []


def test_suggestions_that_change_nothing_are_explained(db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    row = make_transaction(db, make_account(db), "-50", user_category_id=dining.id)
    db.add(Budget(category_id=dining.id, month=TODAY.replace(day=1), amount=100))
    split = make_transaction(db, make_account(db), "-2")
    split.splits = [TransactionSplit(amount=-1), TransactionSplit(amount=-1)]
    db.flush()
    attempts = [
        ("suggest_budget", {"category_id": dining.id, "amount": "100"}, "already the budget"),
        (
            "suggest_budget",
            {"category_id": dining.id, "amount": "5", "month": "2026-11"},
            "this month",
        ),
        (
            "suggest_category",
            {"transaction_id": row.id, "category_id": dining.id},
            "already has that",
        ),
        ("suggest_category", {"transaction_id": split.id, "category_id": dining.id}, "is split"),
        ("suggest_category", {"transaction_id": 999, "category_id": dining.id}, "No transaction"),
        (
            "read_totals",
            {"date_from": "2026-12-02", "date_to": "2026-12-01", "group_by": "month"},
            "must not be before",
        ),
    ]
    for name, values, words in attempts:
        with pytest.raises(TallyError, match=words):
            run(db, name, **values)
