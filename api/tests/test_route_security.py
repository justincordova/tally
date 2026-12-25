"""Every route is checked, so a new one cannot be added without protection."""

import re

import pytest
from fastapi.testclient import TestClient

from tally.main import create_app

PUBLIC = {
    ("get", "/api/health"),
    ("post", "/api/auth/login"),
    ("get", "/api/auth/options"),
    ("post", "/api/auth/signup"),
}
SAFE = {"get", "head", "options"}
ROUTES = sorted(
    (method, path)
    for path, methods in create_app().openapi()["paths"].items()
    for method in methods
)
PROTECTED = [route for route in ROUTES if route not in PUBLIC]
CHANGES = [route for route in PROTECTED if route[0] not in SAFE]


def fill(path: str) -> str:
    return re.sub(r"{(\w+)}", lambda name: "anthropic" if name[1] == "provider" else "1", path)


def test_the_list_of_routes_is_real() -> None:
    assert len(PROTECTED) > 40
    assert {route for route in ROUTES if route in PUBLIC} == PUBLIC
    assert ("delete", "/api/imports/{run_id}") in CHANGES


@pytest.mark.parametrize(("method", "path"), PROTECTED)
def test_needs_a_login(anonymous: TestClient, method: str, path: str) -> None:
    response = anonymous.request(method, fill(path))
    assert (response.status_code, response.json()["detail"]) == (401, "Log in to continue.")


@pytest.mark.parametrize(("method", "path"), CHANGES)
def test_needs_the_csrf_token(client: TestClient, method: str, path: str) -> None:
    for token in (None, "wrong"):
        client.headers.pop("X-CSRF-Token", None)
        headers = {"X-CSRF-Token": token} if token else {}
        response = client.request(method, fill(path), headers=headers)
        assert response.status_code == 403
        assert "out of date" in response.json()["detail"]
    assert client.get("/api/auth/session").status_code == 200
