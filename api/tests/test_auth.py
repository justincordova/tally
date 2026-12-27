import logging
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from typing import cast

import pytest
from conftest import EMAIL, PASSWORD
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr, ValidationError
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.config import AppMode, Settings, get_settings
from tally.main import create_app
from tally.models import User, UserSession
from tally.routes.deps import cookie_name
from tally.services import auth
from tally.services.auth import MAX_FAILURES
from tally.services.default_categories import DEFAULTS


def test_health_reports_ok(anonymous: TestClient) -> None:
    assert anonymous.get("/api/health").json() == {"status": "ok"}


def test_login_sets_protected_cookie_and_stores_only_a_hash(
    anonymous: TestClient, db: Session
) -> None:
    response = anonymous.post(
        "/api/auth/login", json={"email": " Test@Example.com ", "password": "correct horse battery"}
    )
    cookie = response.headers["set-cookie"]
    assert response.status_code == 200
    assert all(flag in cookie for flag in ("HttpOnly", "Secure", "SameSite=strict"))
    stored = db.scalars(select(UserSession)).one()
    assert stored.token_hash not in cookie


NEW = {"email": " Me@Example.com ", "password": "a long password"}


@pytest.fixture
def nobody(db: Session) -> None:
    """A Tally without any accounts yet."""
    db.execute(delete(User))
    db.commit()


def test_signup_logs_in_with_the_default_categories(anonymous: TestClient, db: Session) -> None:
    response = anonymous.post("/api/auth/signup", json=NEW)
    assert (response.status_code, response.json()["email"]) == (200, "me@example.com")
    cookie = response.headers["set-cookie"]
    assert all(flag in cookie for flag in ("HttpOnly", "Secure", "SameSite=strict"))
    assert len(anonymous.get("/api/categories").json()) == len(DEFAULTS)
    assert anonymous.get("/api/accounts").json() == []
    assert anonymous.post("/api/auth/login", json=NEW).status_code == 200


def test_an_email_can_have_one_account(anonymous: TestClient, db: Session) -> None:
    taken = {"email": "TEST@example.com", "password": "a different password"}
    response = anonymous.post("/api/auth/signup", json=taken)
    assert (response.status_code, "set-cookie" in response.headers) == (409, False)
    assert "already has an account" in response.json()["detail"]
    assert anonymous.post("/api/auth/login", json=taken).status_code == 401


def test_parallel_signups_with_one_email_create_one_account(
    anonymous: TestClient, db: Session
) -> None:
    with ThreadPoolExecutor(6) as pool:
        answers = pool.map(lambda _: anonymous.post("/api/auth/signup", json=NEW), range(6))
        statuses = sorted(answer.status_code for answer in answers)
    assert statuses == [200] + [409] * 5
    assert db.scalar(select(func.count()).select_from(User)) == 2


@pytest.mark.parametrize("change", [{"password": "too short"}, {"email": "not an email"}])
def test_signup_checks_the_email_and_password(
    anonymous: TestClient, db: Session, change: dict[str, str]
) -> None:
    assert anonymous.post("/api/auth/signup", json=NEW | change).status_code == 422
    assert db.scalar(select(func.count()).select_from(User)) == 1


def test_other_websites_cannot_send_the_signup_form(anonymous: TestClient) -> None:
    """A page elsewhere can only post plain text without the browser asking Tally first."""
    body = '{"email": "x@example.com", "password": "a long password"}'
    headers = {"Content-Type": "text/plain"}
    response = anonymous.post("/api/auth/signup", content=body, headers=headers)
    assert response.status_code == 422


def test_signups_can_be_turned_off_after_the_first(anonymous: TestClient, nobody: None) -> None:
    closed = get_settings().model_copy(update={"allow_signups": False})
    cast(FastAPI, anonymous.app).dependency_overrides[get_settings] = lambda: closed
    options = "/api/auth/options"
    assert anonymous.get(options).json() == {"has_accounts": False, "can_sign_up": True}
    assert anonymous.post("/api/auth/signup", json=NEW).status_code == 200
    assert anonymous.get(options).json() == {"has_accounts": True, "can_sign_up": False}
    other = NEW | {"email": "other@example.com"}
    assert anonymous.post("/api/auth/signup", json=other).status_code == 403


def test_failures_block_only_their_own_email(anonymous: TestClient) -> None:
    anonymous.post("/api/auth/signup", json=NEW)
    guess = {"email": "test@example.com", "password": "wrong"}
    for _ in range(MAX_FAILURES):
        anonymous.post("/api/auth/login", json=guess)
    assert anonymous.post("/api/auth/login", json=guess).status_code == 429
    assert anonymous.post("/api/auth/login", json=NEW).status_code == 200


def test_session_requires_login(anonymous: TestClient) -> None:
    assert anonymous.get("/api/auth/session").status_code == 401


def test_change_without_csrf_token_is_rejected(client: TestClient) -> None:
    del client.headers["X-CSRF-Token"]
    assert client.post("/api/auth/logout").status_code == 403


def test_logout_revokes_the_session(client: TestClient) -> None:
    token = client.cookies["tally_demo_session"]
    assert client.post("/api/auth/logout").status_code == 204
    client.cookies.set("tally_demo_session", token)
    assert client.get("/api/auth/session").status_code == 401


def test_repeated_failures_are_blocked(client: TestClient) -> None:
    body = {"email": "test@example.com", "password": "wrong"}
    codes = [client.post("/api/auth/login", json=body).status_code for _ in range(MAX_FAILURES + 1)]
    assert codes == [401] * MAX_FAILURES + [429]


def test_mode_must_match_database() -> None:
    with pytest.raises(ValidationError, match="tally_sandbox"):
        Settings(
            app_mode=AppMode.SANDBOX,
            database_url=SecretStr("postgresql+psycopg://u:p@localhost/tally_production"),
        )


def test_parallel_guesses_cannot_pass_the_limit(client: TestClient) -> None:
    guess = {"email": "test@example.com", "password": "wrong"}
    with ThreadPoolExecutor(12) as pool:
        statuses = list(
            pool.map(lambda _: client.post("/api/auth/login", json=guess).status_code, range(12))
        )
    assert statuses.count(401) == MAX_FAILURES


def test_production_refuses_to_start_without_its_volume() -> None:
    url = SecretStr("postgresql+psycopg://u:p@localhost/tally_production")
    with pytest.raises(ValidationError, match=r"compose\.production\.yml"):
        Settings(app_mode=AppMode.PRODUCTION, database_url=url)
    assert Settings(app_mode=AppMode.PRODUCTION, database_url=url, production_volume=True)


def test_database_errors_do_not_log_values(
    anonymous: TestClient, caplog: pytest.LogCaptureFixture
) -> None:
    body = {"email": "private\x00@example.com", "password": "x"}
    with caplog.at_level(logging.DEBUG):
        assert anonymous.post("/api/auth/login", json=body).status_code == 400
    assert "private" not in caplog.text


def test_modes_use_different_cookies() -> None:
    demo = Settings()
    assert cookie_name(demo) != cookie_name(demo.model_copy(update={"app_mode": AppMode.SANDBOX}))


def log_in_elsewhere(
    password: str = "correct horse battery", email: str = "test@example.com"
) -> tuple[TestClient, int]:
    other = TestClient(create_app(), base_url="https://testserver")
    body = {"email": email, "password": password}
    return other, other.post("/api/auth/login", json=body).status_code


def test_name_changes_without_a_password(client: TestClient) -> None:
    assert client.patch("/api/auth/profile", json={"name": " Justin "}).json()["name"] == "Justin"
    assert client.get("/api/auth/session").json()["name"] == "Justin"


def test_login_changes_need_the_current_password(client: TestClient) -> None:
    edit = {"email": "new@example.com", "new_password": "a better password"}
    assert client.patch("/api/auth/profile", json=edit).status_code == 422
    wrong = client.patch("/api/auth/profile", json=edit | {"current_password": "wrong"})
    assert (wrong.status_code, wrong.json()["detail"]) == (
        400,
        "Your current password isn't right.",
    )
    assert client.get("/api/auth/session").json()["email"] == "test@example.com"


def test_wrong_current_passwords_are_limited(client: TestClient) -> None:
    edit = {"new_password": "a better password", "current_password": "wrong"}
    codes = [
        client.patch("/api/auth/profile", json=edit).status_code for _ in range(MAX_FAILURES + 1)
    ]
    assert codes == [400] * MAX_FAILURES + [429]


def test_new_password_ends_other_sessions_but_not_this_one(client: TestClient) -> None:
    other, _ = log_in_elsewhere()
    edit = {"new_password": "a better password", "current_password": "correct horse battery"}
    assert client.patch("/api/auth/profile", json=edit).status_code == 200
    assert other.get("/api/auth/session").status_code == 401
    assert client.get("/api/auth/session").status_code == 200
    assert log_in_elsewhere()[1] == 401
    assert log_in_elsewhere("a better password")[1] == 200


def test_logging_out_other_devices_keeps_this_one(client: TestClient) -> None:
    other, _ = log_in_elsewhere()
    assert client.post("/api/auth/logout-others").status_code == 204
    assert other.get("/api/auth/session").status_code == 401
    assert client.get("/api/auth/session").status_code == 200


def test_new_email_works_at_the_next_login(client: TestClient) -> None:
    edit = {"email": " New@Example.com ", "current_password": "correct horse battery"}
    assert client.patch("/api/auth/profile", json=edit).json()["email"] == "new@example.com"
    assert log_in_elsewhere()[1] == 401
    assert log_in_elsewhere(email="new@example.com")[1] == 200


@pytest.mark.parametrize("edit", [{"email": "not an email"}, {"new_password": "too short"}])
def test_invalid_login_changes_are_rejected(client: TestClient, edit: dict[str, str]) -> None:
    body = edit | {"current_password": "correct horse battery"}
    assert client.patch("/api/auth/profile", json=body).status_code == 422
    assert log_in_elsewhere()[1] == 200


def test_expired_session_is_rejected(client: TestClient, db: Session) -> None:
    assert client.get("/api/auth/session").status_code == 200
    db.execute(update(UserSession).values(expires_at=utc_now() - timedelta(seconds=1)))
    db.commit()
    assert client.get("/api/auth/session").status_code == 401


def test_login_works_again_after_the_waiting_time(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    for _ in range(MAX_FAILURES):
        client.post("/api/auth/login", json={"email": "test@example.com", "password": "wrong"})
    assert log_in(client) == 429
    monkeypatch.setattr(auth, "FAILURE_WINDOW_SECONDS", -1)
    assert log_in(client) == 200


def log_in(client: TestClient) -> int:
    body = {"email": "test@example.com", "password": "correct horse battery"}
    return client.post("/api/auth/login", json=body).status_code


def test_parallel_first_signups_create_one_account(anonymous: TestClient, nobody: None) -> None:
    closed = get_settings().model_copy(update={"allow_signups": False})
    cast(FastAPI, anonymous.app).dependency_overrides[get_settings] = lambda: closed
    bodies = [NEW | {"email": f"person{number}@example.com"} for number in range(4)]
    with ThreadPoolExecutor(4) as pool:
        replies = list(pool.map(lambda body: anonymous.post("/api/auth/signup", json=body), bodies))
    assert sorted(reply.status_code for reply in replies) == [200, 403, 403, 403]


def test_a_flood_of_logins_is_turned_away(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("tally.services.auth.ATTEMPT_WAIT_SECONDS", 0.01)
    limiter = cast(FastAPI, client.app).state.login_limiter
    with limiter.one_attempt():
        response = client.post("/api/auth/login", json={"email": EMAIL, "password": PASSWORD})
    assert response.status_code == 429
