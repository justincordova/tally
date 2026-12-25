"""The few Plaid calls Tally needs, in Tally's own types. Amounts already use Tally's signs."""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from functools import lru_cache
from typing import Protocol

from tally.config import get_settings
from tally.errors import ConflictError, TallyError
from tally.models.enums import AccountType

LOGIN_REQUIRED = "ITEM_LOGIN_REQUIRED"
MUTATED_DURING_PAGINATION = "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION"
NETWORK_ERROR = "NETWORK_ERROR"


class PlaidError(TallyError):
    """A failed Plaid call, reduced to its error code so no request data can leak."""

    status_code = 502

    def __init__(self, code: str) -> None:
        self.code = code
        match code:
            case "ITEM_LOGIN_REQUIRED":
                message = "This bank needs you to log in again."
            case "NETWORK_ERROR":
                message = "Tally could not reach Plaid. Check your connection and try again."
            case _:
                message = f"Plaid could not complete the request ({code})."
        super().__init__(message)


@dataclass(frozen=True, slots=True)
class LinkedItem:
    item_id: str
    access_token: str = field(repr=False)


@dataclass(frozen=True, slots=True)
class BankAccount:
    id: str
    name: str
    mask: str | None
    type: AccountType
    subtype: str | None
    currency: str
    balance: Decimal | None


@dataclass(frozen=True, slots=True)
class BankTransaction:
    id: str
    account_id: str
    pending_id: str | None
    posted_date: date
    authorized_date: date | None
    amount: Decimal
    description: str
    merchant: str | None
    category: str | None
    pending: bool


@dataclass(frozen=True, slots=True)
class SyncPage:
    accounts: Sequence[BankAccount]
    added: Sequence[BankTransaction]
    modified: Sequence[BankTransaction]
    removed: Sequence[str]
    next_cursor: str | None
    has_more: bool
    history_complete: bool


class PlaidClient(Protocol):
    """Every method raises PlaidError when the call fails."""

    def create_link_token(
        self, user_id: int, access_token: str | None = None, select_accounts: bool = False
    ) -> str:
        """Start Link for a new bank, or in update mode when given an access token.

        In update mode, `select_accounts` lets the user add or remove shared accounts.
        """
        ...

    def exchange_public_token(self, public_token: str) -> LinkedItem: ...

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage: ...

    def get_accounts(self, access_token: str) -> Sequence[BankAccount]: ...

    def remove_item(self, access_token: str) -> None: ...


@lru_cache
def get_client() -> PlaidClient:
    """Return the real client. The SDK is imported here so demo mode never loads it."""
    settings = get_settings()
    if settings.is_demo:
        raise ConflictError("Banks cannot be linked in demo mode.")
    if not settings.plaid_configured:
        raise ConflictError("Plaid is not set up. Add its keys to .env and restart Tally.")
    from tally.plaid.sdk import SdkPlaidClient, connect

    return SdkPlaidClient(connect(settings))
