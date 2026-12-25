"""The real client against canned HTTP responses. Nothing here opens a network connection."""

import json
from datetime import date
from decimal import Decimal
from typing import Any

import httpx
import pytest
from fake_plaid import make_settings

from tally.config import AppMode, get_settings
from tally.errors import ConflictError
from tally.models.enums import AccountType
from tally.plaid import client as client_module
from tally.plaid.client import LOGIN_REQUIRED, NETWORK_ERROR, PlaidError, get_client
from tally.plaid.sdk import SdkPlaidClient, connect, to_tally_amount

ACCOUNT = {
    "account_id": "a1",
    "name": "Card",
    "mask": "2222",
    "type": "credit",
    "subtype": "credit card",
    "balances": {"current": 410.1, "available": 90, "iso_currency_code": "USD"},
}
TRANSACTION = {
    "transaction_id": "t1",
    "account_id": "a1",
    "pending_transaction_id": "p1",
    "date": "2026-12-10",
    "authorized_date": "2026-12-09",
    "amount": 12.34,
    "name": "CORNER MKT",
    "merchant_name": "Corner Market",
    "personal_finance_category": {"primary": "FOOD", "detailed": "FOOD_AND_DRINK_COFFEE"},
    "pending": False,
}


class Server:
    """Answers every request with one response and remembers what was sent."""

    def __init__(self, body: dict[str, Any], status: int = 200) -> None:
        self.body, self.status = body, status
        self.requests: list[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(self.status, json=self.body)

    @property
    def sent(self) -> Any:
        return json.loads(self.requests[-1].content)


def client_for(handler: Any, mode: AppMode = AppMode.SANDBOX) -> SdkPlaidClient:
    http = httpx.Client(transport=httpx.MockTransport(handler))
    return SdkPlaidClient(connect(make_settings(mode), http))


@pytest.mark.parametrize(
    ("plaid", "expected"), [(12.34, "-12.34"), (-2000, "2000.00"), (0.1, "-0.10"), (1.005, "-1.01")]
)
def test_plaid_amounts_flip_sign_and_stay_exact(plaid: float, expected: str) -> None:
    assert str(to_tally_amount(plaid)) == expected


def test_sync_page_converts_plaid_data() -> None:
    server = Server(
        {
            "accounts": [ACCOUNT],
            "added": [TRANSACTION],
            "modified": [],
            "removed": [{"transaction_id": "p1", "account_id": "a1"}],
            "next_cursor": "c1",
            "has_more": True,
            "transactions_update_status": "HISTORICAL_UPDATE_COMPLETE",
        }
    )
    page = client_for(server).sync_page("token", "c0")
    assert server.requests[0].url == "https://sandbox.plaid.com/transactions/sync"
    assert server.sent["cursor"] == "c0"
    assert server.sent["options"] == {"personal_finance_category_version": "v2"}
    [transaction] = page.added
    assert (transaction.amount, transaction.pending_id) == (Decimal("-12.34"), "p1")
    assert transaction.posted_date == date(2026, 12, 10)
    assert transaction.authorized_date == date(2026, 12, 9)
    assert transaction.category == "FOOD_AND_DRINK_COFFEE"
    assert (page.removed, page.next_cursor) == (["p1"], "c1")
    assert (page.has_more, page.history_complete) == (True, True)


def test_first_sync_sends_no_cursor_and_treats_an_empty_one_as_none() -> None:
    server = Server(
        {
            "accounts": [],
            "added": [],
            "modified": [],
            "removed": [],
            "next_cursor": "",
            "has_more": False,
            "transactions_update_status": "NOT_READY",
        }
    )
    page = client_for(server).sync_page("token", None)
    assert "cursor" not in server.sent
    assert (page.next_cursor, page.history_complete) == (None, False)


def test_balances_keep_plaids_sign_because_debt_is_positive() -> None:
    brokerage = {
        **ACCOUNT,
        "type": "brokerage",
        "balances": {"current": None, "available": 5, "unofficial_currency_code": "BTC"},
    }
    card, other = client_for(Server({"accounts": [ACCOUNT, brokerage]})).get_accounts("token")
    assert (card.type, card.balance) == (AccountType.CREDIT, Decimal("410.10"))
    assert (other.type, other.balance) == (AccountType.INVESTMENT, Decimal("5.00"))
    assert other.currency == "BTC"


def test_new_link_requests_two_years_of_transactions() -> None:
    server = Server({"link_token": "link-1"})
    assert client_for(server).create_link_token(7) == "link-1"
    assert server.sent["products"] == ["transactions"]
    assert server.sent["transactions"] == {"days_requested": 730}
    assert "redirect_uri" not in server.sent
    assert server.sent["user"] == {"client_user_id": "tally-user-7"}


def test_update_mode_sends_the_token_and_no_products() -> None:
    server = Server({"link_token": "link-1"})
    client_for(server).create_link_token(7, "token")
    assert server.sent["access_token"] == "token"
    assert "products" not in server.sent
    assert "update" not in server.sent
    client_for(server).create_link_token(7, "token", select_accounts=True)
    assert server.sent["update"] == {"account_selection_enabled": True}


def test_exchange_hides_the_token_when_printed() -> None:
    linked = client_for(
        Server({"access_token": "access-secret", "item_id": "i1"})
    ).exchange_public_token("public")
    assert (linked.item_id, linked.access_token) == ("i1", "access-secret")
    assert "access-secret" not in repr(linked)


def test_production_uses_the_production_environment() -> None:
    server = Server({"removed": True})
    client_for(server, AppMode.PRODUCTION).remove_item("token")
    assert server.requests[0].url == "https://production.plaid.com/item/remove"


@pytest.mark.parametrize("status", [400, 429, 500])
def test_api_errors_keep_only_the_code(status: int) -> None:
    body = {
        "error_type": "ITEM_ERROR",
        "error_code": LOGIN_REQUIRED,
        "error_message": "token access-secret is bad",
    }
    with pytest.raises(PlaidError) as caught:
        client_for(Server(body, status)).get_accounts("access-secret")
    assert caught.value.code == LOGIN_REQUIRED
    assert "access-secret" not in str(caught.value)
    assert caught.value.__suppress_context__


def test_unreadable_errors_and_network_failures_are_reported() -> None:
    with pytest.raises(PlaidError) as caught:
        client_for(lambda _: httpx.Response(502, text="<html>")).get_accounts("token")
    assert caught.value.code == "HTTP_502"

    def fail(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("slow", request=request)

    with pytest.raises(PlaidError) as caught:
        client_for(fail).get_accounts("token")
    assert caught.value.code == NETWORK_ERROR


def test_demo_mode_never_builds_a_client() -> None:
    assert get_settings().is_demo
    with pytest.raises(ConflictError, match="demo"):
        get_client()


def test_the_client_needs_keys(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(client_module, "get_settings", lambda: make_settings(plaid_secret=None))
    with pytest.raises(ConflictError, match="Plaid is not set up"):
        get_client.__wrapped__()
    monkeypatch.setattr(client_module, "get_settings", make_settings)
    assert isinstance(get_client.__wrapped__(), SdkPlaidClient)
