import hashlib
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from cryptography.fernet import Fernet
from pydantic import SecretStr

from tally.config import Settings
from tally.errors import ConflictError

MIN_PASSWORD_LENGTH = 12
MAX_PASSWORD_LENGTH = 1024

_hasher = PasswordHasher()
# Checked when an email is unknown, so both failures take about the same time.
_DUMMY_HASH = _hasher.hash(secrets.token_urlsafe(16))


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        matches = _hasher.verify(password_hash or _DUMMY_HASH, password)
    except VerificationError, InvalidHashError:
        return False
    return matches and password_hash is not None


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    """Hash a random session token, so a leaked database cannot be used to log in."""
    return hashlib.sha256(token.encode()).hexdigest()


def encrypt(value: str, key: SecretStr) -> str:
    return Fernet(key.get_secret_value()).encrypt(value.encode()).decode()


def decrypt(value: str, key: SecretStr) -> str:
    return Fernet(key.get_secret_value()).decrypt(value.encode()).decode()


def token_key(settings: Settings) -> SecretStr:
    """Return a key that is known to work, so a new token is never lost to a bad setting."""
    if settings.token_encryption_key is None:
        raise ConflictError("TOKEN_ENCRYPTION_KEY is not set.")
    try:
        encrypt("", settings.token_encryption_key)
    except ValueError:
        raise ConflictError("TOKEN_ENCRYPTION_KEY is not a valid Fernet key.") from None
    return settings.token_encryption_key
