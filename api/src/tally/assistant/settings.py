from dataclasses import dataclass
from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken
from pydantic import SecretStr
from sqlalchemy.orm import Session

from tally.config import Settings
from tally.models import AssistantSettings
from tally.models.enums import AssistantModel
from tally.plaid.items import token_key
from tally.security import decrypt, encrypt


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
    saved = db.get(AssistantSettings, 1)
    if saved is None:
        saved = AssistantSettings(id=1, model=AssistantModel.SONNET)
        for area in Access.__slots__:
            setattr(saved, f"can_read_{area}", True)
        db.add(saved)
    return saved


def save_api_key(saved: AssistantSettings, api_key: str | None, settings: Settings) -> None:
    saved.encrypted_api_key = (
        None if api_key is None else encrypt(api_key, encryption_key(settings))
    )


def read_api_key(saved: AssistantSettings, settings: Settings) -> str | None:
    if saved.encrypted_api_key is None:
        return None
    try:
        return decrypt(saved.encrypted_api_key, encryption_key(settings))
    except InvalidToken:
        return None


def access_of(saved: AssistantSettings) -> Access:
    return Access(
        transactions=saved.can_read_transactions,
        budgets=saved.can_read_budgets,
        accounts=saved.can_read_accounts,
        bills=saved.can_read_bills,
    )
