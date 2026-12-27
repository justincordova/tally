from dataclasses import dataclass
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken
from pydantic import SecretStr
from sqlalchemy.orm import Session

from tally.assistant.providers import DEFAULT_ANTHROPIC_MODEL, Connection
from tally.config import Settings
from tally.models import AssistantAccount, AssistantSettings
from tally.models.enums import AssistantProvider
from tally.ownership import owner_of
from tally.security import decrypt, encrypt, token_key


@dataclass(frozen=True, slots=True)
class Access:
    transactions: bool = True
    budgets: bool = True
    accounts: bool = True
    bills: bool = True


@lru_cache
def temporary_key() -> SecretStr:
    """Demo mode has no .env, so its saved API key only works until the server restarts."""
    return SecretStr(Fernet.generate_key().decode())


def encryption_key(settings: Settings) -> SecretStr:
    return temporary_key() if settings.token_encryption_key is None else token_key(settings)


def load_settings(db: Session) -> AssistantSettings:
    """The saved settings, or a new row that the caller can commit."""
    saved = db.get(AssistantSettings, owner_of(db))
    if saved is None:
        saved = AssistantSettings(user_id=owner_of(db), provider=AssistantProvider.ANTHROPIC)
        for area in Access.__slots__:
            setattr(saved, f"can_read_{area}", True)
        db.add(saved)
    return saved


def load_account(db: Session, provider: AssistantProvider) -> AssistantAccount:
    """The saved account, or a new row that the caller can commit."""
    account = db.get(AssistantAccount, (owner_of(db), provider))
    if account is None:
        account = AssistantAccount(user_id=owner_of(db), provider=provider)
        if provider == AssistantProvider.ANTHROPIC:
            account.model = DEFAULT_ANTHROPIC_MODEL
        db.add(account)
    return account


def save_api_key(account: AssistantAccount, api_key: str | None, settings: Settings) -> None:
    account.encrypted_api_key = (
        None if api_key is None else encrypt(api_key, encryption_key(settings))
    )


def read_api_key(account: AssistantAccount, settings: Settings) -> str | None:
    if account.encrypted_api_key is None:
        return None
    try:
        return decrypt(account.encrypted_api_key, encryption_key(settings))
    except InvalidToken:
        # Encrypted with a key that is gone, as after a demo restart. The user enters it again.
        return None


def read_connection(account: AssistantAccount, settings: Settings) -> Connection | None:
    """How to reach the provider, or None if its key or address is missing."""
    api_key = read_api_key(account, settings)
    if account.provider == AssistantProvider.CUSTOM:
        if account.base_url not in settings.custom_servers:
            return None
    elif api_key is None:
        return None
    return Connection(account.provider, api_key, account.base_url)


def access_of(saved: AssistantSettings) -> Access:
    return Access(
        transactions=saved.can_read_transactions,
        budgets=saved.can_read_budgets,
        accounts=saved.can_read_accounts,
        bills=saved.can_read_bills,
    )
