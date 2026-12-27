"""Save the demo's API responses as JSON files, for the browse-only GitHub Pages build.

Run it against an empty, migrated demo database:
    uv run python -m tally.demo.export ../web/public/demo

It needs the development dependencies, because it calls the real app through FastAPI's test client.
"""

import argparse
import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient

from tally.clock import DEMO_TODAY, add_months, month_start
from tally.config import get_settings
from tally.db import system_session
from tally.demo.generate import MONTHS
from tally.errors import TallyError
from tally.main import create_app
from tally.services.setup import DEMO_EMAIL, DEMO_PASSWORD, prepare

SINGLE_PATHS = (
    "/accounts",
    "/categories",
    "/plaid/items",
    "/recurring",
    "/rules",
    "/sync/runs",
    "/transactions/review-count",
    "/transactions/transfer-pairs",
)


def fetch(client: TestClient, path: str, **query: str | int) -> Any:
    response = client.get(f"/api{path}", params=query)
    response.raise_for_status()
    return response.json()


def fetch_transactions(client: TestClient) -> list[Any]:
    page = fetch(client, "/transactions", limit=200)
    items: list[Any] = page["items"]
    while page["next_cursor"]:
        page = fetch(client, "/transactions", limit=200, cursor=page["next_cursor"])
        items += page["items"]
    return items


def collect(client: TestClient) -> dict[str, Any]:
    """Map each file name to its contents. web/src/demo/saved-data.ts reads the same names."""
    login = {"email": DEMO_EMAIL, "password": DEMO_PASSWORD}
    client.post("/api/auth/login", json=login).raise_for_status()
    files = {path[1:].replace("/", "-"): fetch(client, path) for path in SINGLE_PATHS}
    files["auth-session"] = fetch(client, "/auth/session") | {"csrf_token": ""}
    files["transactions"] = fetch_transactions(client)
    for index in range(MONTHS):
        month = f"{add_months(month_start(DEMO_TODAY), -index):%Y-%m}"
        files[f"dashboard-{month}"] = fetch(client, "/dashboard", month=month)
        files[f"budgets-{month}"] = fetch(client, "/budgets", month=month)
    now = month_start(DEMO_TODAY)
    span = {"from": f"{add_months(now, 1 - MONTHS):%Y-%m}", "to": f"{now:%Y-%m}"}
    files["reports-spending"] = fetch(client, "/reports/spending", **span)
    # The Budgets page can plan one month ahead.
    ahead = f"{add_months(month_start(DEMO_TODAY), 1):%Y-%m}"
    files[f"budgets-{ahead}"] = fetch(client, "/budgets", month=ahead)
    return files


def main() -> None:
    parser = argparse.ArgumentParser(description="Export the demo for GitHub Pages.")
    parser.add_argument("folder", type=Path)
    folder: Path = parser.parse_args().folder
    settings = get_settings()
    if not settings.is_demo:
        raise TallyError("Only the generated demo data can be exported. Set APP_MODE=demo.")
    with system_session() as db:
        prepare(db, settings)
        db.commit()
    with TestClient(create_app(), base_url="https://localhost") as client:
        files = collect(client)
    folder.mkdir(parents=True, exist_ok=True)
    for name, contents in files.items():
        (folder / f"{name}.json").write_text(json.dumps(contents, separators=(",", ":")))


if __name__ == "__main__":
    main()
