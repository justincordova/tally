from enum import StrEnum
from functools import lru_cache
from pathlib import Path
from typing import Self
from zoneinfo import ZoneInfo

from pydantic import SecretStr, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict
from sqlalchemy.engine import make_url
from sqlalchemy.exc import ArgumentError


class AppMode(StrEnum):
    DEMO = "demo"
    SANDBOX = "sandbox"
    PRODUCTION = "production"


class LogLevel(StrEnum):
    DEBUG = "DEBUG"
    INFO = "INFO"
    WARNING = "WARNING"
    ERROR = "ERROR"


class Settings(BaseSettings):
    """Typed settings. Pydantic reads each field from the matching environment variable."""

    model_config = SettingsConfigDict(
        env_file=".env", extra="ignore", env_ignore_empty=True, hide_input_in_errors=True
    )

    app_mode: AppMode = AppMode.DEMO
    database_url: SecretStr = SecretStr(
        "postgresql+psycopg://tally:tally@localhost:5432/tally_demo"
    )
    production_volume: bool = False
    timezone: str = "America/New_York"
    session_days: int = 30
    log_level: LogLevel = LogLevel.INFO

    plaid_client_id: str | None = None
    plaid_secret: SecretStr | None = None
    token_encryption_key: SecretStr | None = None
    allow_production_linking: bool = False
    allow_signups: bool = True
    # Anyone with an account can make Tally call these, so only the owner's .env can add one.
    assistant_servers: str = ""

    backup_encryption_key: SecretStr | None = None
    backup_dir: Path = Path("backups")
    scheduler_enabled: bool = True

    @field_validator("timezone")
    @classmethod
    def timezone_exists(cls, value: str) -> str:
        try:
            ZoneInfo(value)
        except (KeyError, ValueError, OSError) as error:
            raise ValueError("TIMEZONE needs a name like America/New_York") from error
        return value

    @field_validator("log_level", mode="before")
    @classmethod
    def log_level_exists(cls, value: str) -> str:
        level = value.strip().upper()
        if level not in LogLevel:
            raise ValueError(f"LOG_LEVEL needs one of {', '.join(LogLevel)}")
        return level

    @model_validator(mode="after")
    def mode_matches_database(self) -> Self:
        expected = f"tally_{self.app_mode}"
        try:
            actual = make_url(self.database_url.get_secret_value()).database
        except ArgumentError, ValueError:
            # The original error can quote the address, which holds the password.
            raise ValueError("DATABASE_URL is not a valid database address") from None
        if actual != expected:
            raise ValueError(f"APP_MODE={self.app_mode} needs database {expected}, got {actual}")
        return self

    @model_validator(mode="after")
    def production_uses_its_own_volume(self) -> Self:
        """Without the override file, Compose would store real data on a disposable volume."""
        if self.app_mode is AppMode.PRODUCTION and not self.production_volume:
            raise ValueError(
                "Production needs compose.production.yml. Set "
                "COMPOSE_FILE=compose.yml:compose.production.yml in .env"
            )
        return self

    @property
    def custom_servers(self) -> list[str]:
        addresses = (address.strip().rstrip("/") for address in self.assistant_servers.split(","))
        return [address for address in addresses if address]

    @property
    def is_demo(self) -> bool:
        return self.app_mode is AppMode.DEMO

    @property
    def plaid_configured(self) -> bool:
        return not self.is_demo and all(
            (self.plaid_client_id, self.plaid_secret, self.token_encryption_key)
        )


@lru_cache
def get_settings() -> Settings:
    return Settings()
