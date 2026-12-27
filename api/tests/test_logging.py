"""What the log says, and above all what it never says."""

import logging
import re
import sys
from collections.abc import Iterator
from io import StringIO
from typing import Any

import httpx2
import pytest
from factories import make_account, make_transaction
from fake_plaid import TOKEN, FakePlaid, bank_transaction, make_item, make_settings
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy.orm import Session

from tally.assistant.openai_sdk import CompatibleClient
from tally.assistant.providers import Connection
from tally.config import LogLevel, Settings, get_settings
from tally.log import HANDLER_NAME, SafeFormatter, setup_logging
from tally.main import create_app
from tally.plaid import sync
from tally.routes import accounts
from tally.routes.assistant import get_client_factory
from tally.services.auth import MAX_FAILURES
from tally.services.default_categories import seed_categories

EMAIL = "test@example.com"
PASSWORD = "correct horse battery"
SECRETS = ("Private Clinic", "4321.09", "secret note", EMAIL, "sk-private-key", TOKEN)


def lines(logs: StringIO, name: str) -> list[str]:
    return [line for line in logs.getvalue().splitlines() if f" {name} [" in line]


def assert_private(text: str) -> None:
    assert [secret for secret in SECRETS if secret in text] == []


def add_private_row(db: Session) -> None:
    make_transaction(
        db,
        make_account(db),
        "-4321.09",
        merchant="Private Clinic",
        description="Private Clinic",
        notes="secret note",
    )
    db.commit()


def test_a_request_is_one_line_with_its_template_and_id(
    client: TestClient, db: Session, logs: StringIO
) -> None:
    add_private_row(db)
    response = client.get("/api/transactions/1")
    client.get("/api/transactions", params={"search": "Private Clinic"})
    client.get("/api/Private Clinic")
    client.patch("/api/transactions/1", json={"notes": 5})
    first, second, third, fourth = lines(logs, "tally.log")
    request_id = response.headers["X-Request-ID"]
    assert f"INFO tally.log [{request_id}] GET /api/transactions/{{transaction_id}} 200" in first
    assert re.search(r" in \d+ ms$", first)
    assert "GET /api/transactions 200" in second
    assert "GET (no route) 404" in third
    assert "PATCH /api/transactions/{transaction_id} 422" in fourth
    assert_private("\n".join([first, second, third, fourth]))


@pytest.mark.parametrize(
    ("sent", "kept"),
    [
        ("abcdef12-3456", True),
        ("short", False),
        ("x" * 65, False),
        ("me@example.com", False),
        ("abcdefgh ERROR fake", False),
    ],
)
def test_only_a_well_formed_request_id_is_reused(
    anonymous: TestClient, sent: str, kept: bool
) -> None:
    returned = anonymous.get("/api/health", headers={"X-Request-ID": sent}).headers["X-Request-ID"]
    assert (returned == sent) is kept
    assert re.fullmatch(r"[A-Za-z0-9-]{8,64}", returned)


def test_every_line_of_a_request_has_its_id(client: TestClient, logs: StringIO) -> None:
    body = {"email": EMAIL, "password": PASSWORD}
    request_id = client.post("/api/auth/login", json=body).headers["X-Request-ID"]
    [login] = lines(logs, "tally.routes.auth")
    [request] = lines(logs, "tally.log")
    assert f"INFO tally.routes.auth [{request_id}] Logged in" in login
    assert f"[{request_id}]" in request
    assert client.get("/api/health").headers["X-Request-ID"] != request_id


def test_health_checks_are_quiet(anonymous: TestClient, logs: StringIO) -> None:
    anonymous.get("/api/health")
    [line] = lines(logs, "tally.log")
    assert "DEBUG" in line


def test_failed_logins_are_noted_without_saying_whose(client: TestClient, logs: StringIO) -> None:
    for _ in range(MAX_FAILURES + 1):
        client.post("/api/auth/login", json={"email": EMAIL, "password": "sk-private-key"})
    noted = lines(logs, "tally.routes.auth")
    assert len(noted) == MAX_FAILURES + 1
    assert all("WARNING" in line for line in noted)
    assert "too many failures" in noted[-1]
    assert_private(logs.getvalue())


def test_login_changes_are_noted_without_values(client: TestClient, logs: StringIO) -> None:
    edit = {"email": "new@example.com", "new_password": "a better password"}
    client.patch("/api/auth/profile", json=edit | {"current_password": "wrong"})
    client.patch("/api/auth/profile", json=edit | {"current_password": PASSWORD})
    [refused] = lines(logs, "tally.services.auth")
    email, password = lines(logs, "tally.routes.auth")
    assert "Password check failed" in refused
    assert "Email changed" in email
    assert "Password changed" in password
    assert "new@example.com" not in logs.getvalue()
    assert "a better password" not in logs.getvalue()


def test_an_unexpected_error_is_logged_once_and_hides_its_message(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    def crash(_: object) -> None:
        try:
            raise ValueError(SECRETS[0])
        except ValueError as error:
            raise RuntimeError(SECRETS[2]) from error

    monkeypatch.setattr(accounts.accounts, "list_accounts", crash)
    response = client.get("/api/accounts")
    request_id = response.headers["X-Request-ID"]
    assert response.status_code == 500
    assert response.json() == {
        "detail": "Something went wrong in Tally. Try again.",
        "request_id": request_id,
    }
    written = logs.getvalue()
    assert written.count("Unexpected error") == 1
    assert f"ERROR tally.log [{request_id}] GET /api/accounts 500" in written
    assert "RuntimeError\n\nCaused by:\nTraceback" in written
    assert "in crash" in written
    assert_private(written)


def test_a_database_error_shows_its_code_but_no_values(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    from tally.services import category_admin

    monkeypatch.setattr(category_admin, "check_name", lambda *_: None)
    body = {"name": "Private Clinic", "group": "Health", "kind": "expense"}
    assert client.post("/api/categories", json=body).status_code == 201
    response = client.post("/api/categories", json=body)
    assert response.status_code == 409
    assert "Reload" in response.json()["detail"]
    assert "UniqueViolation (23505)" in logs.getvalue()
    assert_private(logs.getvalue())


def test_a_failed_sync_logs_no_bank_data(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    item = make_item(db)
    plaid = FakePlaid()
    row = bank_transaction("t1", "-4321.09", merchant="Private Clinic", account_id="unknown")
    plaid.add_page(None, "c1", added=[row])
    plaid.add_page("c1", "c2", added=[bank_transaction("t2", "-4321.09", merchant="Private\x00")])
    [run] = sync.sync_items(plaid, make_settings(), 1)
    assert run.error == "Plaid sent a transaction for an account it did not list."
    plaid.add_page(None, "c1")
    sync.sync_items(plaid, make_settings(), 1)
    [run] = sync.sync_items(plaid, make_settings(), 1)
    assert run.status == "failed"
    written = logs.getvalue()
    assert f"INFO tally.plaid.sync [-] Sync of bank {item.id} finished in" in written
    assert "0 added, 0 modified, 0 removed" in written
    assert f"ERROR tally.plaid.sync [-] Sync of bank {item.id} failed" in written
    assert "Traceback" in written
    assert "Private" not in written
    assert_private(written)


def use_model(client: TestClient, reply: httpx2.MockTransport) -> None:
    """Put the real client for a custom server behind canned HTTP answers."""

    def connect(connection: Connection) -> CompatibleClient:
        http = httpx2.Client(transport=reply)
        return CompatibleClient("The server", "http://local", connection.api_key or "none", http)

    app = client.app
    assert isinstance(app, FastAPI)
    app.dependency_overrides[get_client_factory] = lambda: connect


def test_a_failed_answer_logs_no_question_key_or_data(
    client: TestClient, db: Session, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    monkeypatch.setattr("time.sleep", lambda _: None)
    add_private_row(db)

    def reply(request: httpx2.Request) -> httpx2.Response:
        if request.method == "GET":
            return httpx2.Response(200, json={"data": [{"id": "m"}]})
        return httpx2.Response(500, json={"error": {"message": "Private Clinic 4321.09"}})

    use_model(client, httpx2.MockTransport(reply))
    settings = get_settings().model_copy(update={"assistant_servers": "http://local"})
    client.app.dependency_overrides[get_settings] = lambda: settings  # type: ignore[attr-defined]
    edit = {"api_key": "sk-private-key", "base_url": "http://local"}
    assert client.patch("/api/assistant/accounts/custom", json=edit).status_code == 200
    client.patch("/api/assistant/settings", json={"provider": "custom"})
    question = {"messages": [{"role": "user", "text": "secret note about Private Clinic"}]}
    # The debug lines of the SDK hold whole requests. The next test shows they are never written.
    logs.truncate(0)
    logging.getLogger("openai").setLevel(logging.WARNING)
    assert "error 500" in client.post("/api/assistant/chat", json=question).text
    monkeypatch.setattr(CompatibleClient, "stream", crash_midway)
    assert "Something went wrong" in client.post("/api/assistant/chat", json=question).text
    written = logs.getvalue()
    assert "WARNING tally.assistant.chat" in written
    assert "ERROR tally.assistant.chat" in written
    assert "KeyError" in written
    assert_private(written)


def crash_midway(*_: Any) -> Iterator[str]:
    yield "Private Clinic"
    raise KeyError(SECRETS[0])


@pytest.mark.parametrize("level", LogLevel)
def test_libraries_stay_quiet_at_every_level(
    monkeypatch: pytest.MonkeyPatch, level: LogLevel
) -> None:
    written = StringIO()
    monkeypatch.setattr(sys, "stderr", written)
    try:
        setup_logging(level)
        setup_logging(level)
        named = [handler.name for handler in logging.getLogger().handlers]
        for library in ("openai", "anthropic", "httpx", "httpcore", "plaid", "sqlalchemy.engine"):
            logging.getLogger(library).setLevel(logging.NOTSET)
            logging.getLogger(library).info("private")
        logging.getLogger("uvicorn.access").warning("private")
        logging.getLogger("tally.x").error("shown")
    finally:
        monkeypatch.undo()
        setup_logging("INFO")
    assert named.count(HANDLER_NAME) == 1
    assert "private" not in written.getvalue()
    assert written.getvalue().count("shown") == 1


def test_log_level_is_checked(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("LOG_LEVEL", " debug ")
    assert Settings().log_level is LogLevel.DEBUG
    monkeypatch.setenv("LOG_LEVEL", "")
    assert Settings().log_level is LogLevel.INFO
    monkeypatch.setenv("LOG_LEVEL", "loud")
    with pytest.raises(ValidationError, match="LOG_LEVEL needs one of DEBUG, INFO, WARNING, ERROR"):
        Settings()


def test_startup_names_the_version_and_mode_only(db: Session, logs: StringIO) -> None:
    with TestClient(create_app()):
        pass
    started = lines(logs, "tally.main")
    assert re.search(r"Tally [\d.]+ is starting in demo mode", started[0])
    assert "stopped" in started[-1]


def test_a_traceback_ignores_an_error_that_was_hidden_on_purpose() -> None:
    try:
        try:
            raise ValueError("hidden")
        except ValueError:
            raise KeyError("shown") from None
    except KeyError as error:
        text = SafeFormatter().formatException((type(error), error, error.__traceback__))
    assert text.endswith("KeyError")
    assert "ValueError\n" not in text


def test_imports_are_counted_in_the_log_without_their_rows(
    client: TestClient, db: Session, logs: StringIO
) -> None:
    account = make_account(db)
    seed_categories(db)
    db.commit()
    mapping = (
        '{"date_column":"Date","date_format":"YYYY-MM-DD",'
        '"description_column":"Description","amount_column":"Amount"}'
    )

    def send(amount: str) -> None:
        content = f"Date,Description,Amount\n2026-12-01,Private Clinic,{amount}"
        client.post(
            "/api/imports",
            data={"account_id": str(account.id), "mapping": mapping},
            files={"file": ("Private Clinic.csv", content, "text/csv")},
        )

    send("-4321.09")
    send("4321.09x")
    client.delete("/api/imports/1")
    written = logs.getvalue()
    assert "Import 1 saved: 1 imported, 0 duplicates, 0 skipped" in written
    assert "Import 2 failed: TallyError" in written
    assert "Import 1 undone: 1 transactions deleted" in written
    assert_private(written)


def test_settings_never_print_a_database_address(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DATABASE_URL", "not an address with hunter2")
    with pytest.raises(ValidationError, match="DATABASE_URL is not a valid") as caught:
        Settings()
    assert "hunter2" not in str(caught.value)
    assert "hunter2" not in repr(Settings.model_construct(database_url=SecretStr("hunter2")))
