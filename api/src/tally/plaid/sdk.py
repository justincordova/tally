"""The real Plaid client. This is the only module that touches Plaid's SDK, floats, or signs."""

from collections.abc import Iterator, Sequence
from contextlib import contextmanager
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

import httpx
from plaid import Plaid, PlaidEnvironment
from plaid.core.api_error import ApiError
from plaid.types.account_base import AccountBase
from plaid.types.transaction import Transaction

from tally.config import AppMode, Settings
from tally.models.enums import LIABILITY_TYPES, AccountType
from tally.plaid.client import (
    NETWORK_ERROR,
    BankAccount,
    BankTransaction,
    LinkedItem,
    PlaidError,
    SyncPage,
)

ENVIRONMENTS = {
    AppMode.SANDBOX: PlaidEnvironment.SANDBOX,
    AppMode.PRODUCTION: PlaidEnvironment.PRODUCTION,
}
ACCOUNT_TYPES = {
    **{kind.value: kind for kind in AccountType},
    "brokerage": AccountType.INVESTMENT,
}
TIMEOUT_SECONDS = 30
HISTORY_DAYS = 730
PAGE_SIZE = 500


def connect(settings: Settings, http: httpx.Client | None = None) -> Plaid:
    if settings.plaid_client_id is None or settings.plaid_secret is None:
        raise ValueError("Plaid keys are missing")
    return Plaid(
        environment=ENVIRONMENTS[settings.app_mode],
        client_id=settings.plaid_client_id,
        secret=settings.plaid_secret.get_secret_value(),
        timeout=TIMEOUT_SECONDS,
        httpx_client=http,
    )


def to_money(value: float) -> Decimal:
    return Decimal(str(value)).quantize(Decimal("0.01"), ROUND_HALF_UP)


def to_tally_amount(plaid_amount: float) -> Decimal:
    """Flip Plaid's sign. Plaid sends money out as positive; Tally stores it as negative."""
    return -to_money(plaid_amount)


def error_code(error: ApiError) -> str:
    body: Any = error.body
    code = body.get("error_code") if isinstance(body, dict) else getattr(body, "error_code", None)
    return code if isinstance(code, str) else f"HTTP_{error.status_code}"


@contextmanager
def safe_errors() -> Iterator[None]:
    """Replace SDK errors, dropping the original so its headers and body are never logged."""
    try:
        yield
    except ApiError as error:
        raise PlaidError(error_code(error)) from None
    except httpx.TransportError:
        raise PlaidError(NETWORK_ERROR) from None


def convert_account(account: AccountBase) -> BankAccount:
    kind = ACCOUNT_TYPES.get(account.type, AccountType.OTHER)
    balance = account.balances.current
    if balance is None and kind not in LIABILITY_TYPES:
        balance = account.balances.available
    return BankAccount(
        id=account.account_id,
        name=account.name,
        mask=account.mask,
        type=kind,
        subtype=account.subtype,
        currency=account.balances.iso_currency_code
        or account.balances.unofficial_currency_code
        or "USD",
        balance=None if balance is None else to_money(balance),
    )


def convert_transaction(transaction: Transaction) -> BankTransaction:
    category = transaction.personal_finance_category
    return BankTransaction(
        id=transaction.transaction_id,
        account_id=transaction.account_id,
        pending_id=transaction.pending_transaction_id,
        posted_date=transaction.date,
        authorized_date=transaction.authorized_date,
        amount=to_tally_amount(transaction.amount),
        description=transaction.name,
        merchant=transaction.merchant_name,
        category=category.detailed if category else None,
        pending=transaction.pending,
    )


class SdkPlaidClient:
    def __init__(self, plaid: Plaid) -> None:
        self._plaid = plaid

    def create_link_token(
        self, user_id: int, access_token: str | None = None, select_accounts: bool = False
    ) -> str:
        # History length and products are fixed when a bank is first linked.
        purpose: dict[str, Any] = (
            {"access_token": access_token}
            if access_token
            else {
                "products": ["transactions"],
                "transactions": {"days_requested": HISTORY_DAYS},
            }
        )
        if access_token and select_accounts:
            purpose["update"] = {"account_selection_enabled": True}
        with safe_errors():
            response = self._plaid.link.create_token(
                client_name="Tally",
                language="en",
                country_codes=["US"],
                user={"client_user_id": f"tally-user-{user_id}"},
                **purpose,
            )
        return str(response.link_token)

    def exchange_public_token(self, public_token: str) -> LinkedItem:
        with safe_errors():
            response = self._plaid.item.exchange_public_token(public_token=public_token)
        return LinkedItem(item_id=response.item_id, access_token=response.access_token)

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage:
        position = {"cursor": cursor} if cursor else {}
        with safe_errors():
            page = self._plaid.transactions.sync(
                access_token=access_token,
                count=PAGE_SIZE,
                options={"personal_finance_category_version": "v2"},
                **position,
            )
        return SyncPage(
            accounts=[convert_account(account) for account in page.accounts],
            added=[convert_transaction(transaction) for transaction in page.added],
            modified=[convert_transaction(transaction) for transaction in page.modified],
            removed=[transaction.transaction_id for transaction in page.removed],
            # Plaid sends an empty cursor while the first load is not ready.
            next_cursor=page.next_cursor or None,
            has_more=page.has_more,
            history_complete=page.transactions_update_status == "HISTORICAL_UPDATE_COMPLETE",
        )

    def get_accounts(self, access_token: str) -> Sequence[BankAccount]:
        with safe_errors():
            response = self._plaid.accounts.get(access_token=access_token)
        return [convert_account(account) for account in response.accounts]

    def remove_item(self, access_token: str) -> None:
        with safe_errors():
            self._plaid.item.remove(access_token=access_token)
