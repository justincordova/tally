from collections import defaultdict
from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from typing import Any

from cryptography.fernet import Fernet
from pydantic import SecretStr
from sqlalchemy.orm import Session

from tally.config import AppMode, Settings
from tally.models import PlaidItem
from tally.models.enums import AccountType
from tally.plaid.client import BankAccount, BankTransaction, LinkedItem, PlaidError, SyncPage
from tally.security import encrypt

TOKEN_KEY = SecretStr(Fernet.generate_key().decode())
TOKEN = "access-secret-1"


def make_settings(mode: AppMode = AppMode.SANDBOX, **values: Any) -> Settings:
    """Settings for code under test. The database itself still comes from conftest.py."""
    defaults: dict[str, Any] = {
        "app_mode": mode,
        "database_url": SecretStr(f"postgresql+psycopg://u:p@localhost/tally_{mode}"),
        "production_volume": True,
        "plaid_client_id": "client-id",
        "plaid_secret": SecretStr("plaid-secret"),
        "token_encryption_key": TOKEN_KEY,
    }
    return Settings(**{**defaults, **values})


def make_item(db: Session, token: str = TOKEN, **values: Any) -> PlaidItem:
    defaults = {"provider_item_id": f"item-{token}", "institution_name": "First Bank"}
    item = PlaidItem(encrypted_access_token=encrypt(token, TOKEN_KEY), **{**defaults, **values})
    db.add(item)
    db.commit()
    return item


def bank_account(id: str = "checking", balance: str | None = "500", **values: Any) -> BankAccount:
    defaults: dict[str, Any] = {
        "name": "Checking",
        "mask": "1111",
        "type": AccountType.DEPOSITORY,
        "subtype": "checking",
        "currency": "USD",
    }
    amount = None if balance is None else Decimal(balance)
    return BankAccount(id=id, balance=amount, **{**defaults, **values})


def bank_transaction(id: str, amount: str = "-10", **values: Any) -> BankTransaction:
    defaults: dict[str, Any] = {
        "account_id": "checking",
        "pending_id": None,
        "posted_date": date(2026, 12, 10),
        "authorized_date": None,
        "description": "Corner Market",
        "merchant": None,
        "category": None,
        "pending": False,
    }
    return BankTransaction(id=id, amount=Decimal(amount), **{**defaults, **values})


class FakePlaid:
    """An in-memory PlaidClient. Each access token has its own accounts and chain of pages."""

    def __init__(self) -> None:
        self.accounts: dict[str, list[BankAccount]] = defaultdict(lambda: [bank_account()])
        self.pages: dict[tuple[str, str | None], SyncPage] = {}
        self.errors: dict[tuple[str, str | None], list[Exception]] = defaultdict(list)
        self.remove_error: PlaidError | None = None
        self.cursors_requested: list[str | None] = []
        self.link_tokens_for: list[str | None] = []
        self.account_selection: list[bool] = []
        self.exchanged: list[str] = []
        self.removed: list[str] = []

    def add_page(
        self,
        cursor: str | None,
        next_cursor: str | None,
        token: str = TOKEN,
        added: Sequence[BankTransaction] = (),
        modified: Sequence[BankTransaction] = (),
        removed: Sequence[str] = (),
        accounts: Sequence[BankAccount] = (),
        has_more: bool = False,
        history_complete: bool = True,
    ) -> None:
        self.pages[token, cursor] = SyncPage(
            accounts, added, modified, removed, next_cursor, has_more, history_complete
        )

    def create_link_token(
        self, user_id: int, access_token: str | None = None, select_accounts: bool = False
    ) -> str:
        self.account_selection.append(select_accounts)
        self.link_tokens_for.append(access_token)
        return "link-token"

    def exchange_public_token(self, public_token: str) -> LinkedItem:
        self.exchanged.append(public_token)
        return LinkedItem(item_id=f"item-{public_token}", access_token=TOKEN)

    def sync_page(self, access_token: str, cursor: str | None) -> SyncPage:
        self.cursors_requested.append(cursor)
        if self.errors[access_token, cursor]:
            raise self.errors[access_token, cursor].pop(0)
        unchanged = SyncPage((), (), (), (), cursor, False, True)
        return self.pages.get((access_token, cursor), unchanged)

    def get_accounts(self, access_token: str) -> Sequence[BankAccount]:
        return self.accounts[access_token]

    def remove_item(self, access_token: str) -> None:
        if self.remove_error:
            raise self.remove_error
        self.removed.append(access_token)
