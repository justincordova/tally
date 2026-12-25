from sqlalchemy import ForeignKey, String, true
from sqlalchemy.orm import Mapped, mapped_column

from tally.models.base import Base
from tally.models.enums import AssistantProvider
from tally.ownership import Owned


class AssistantSettings(Owned, Base):
    """Which provider answers, and which areas of Tally the assistant may read."""

    __tablename__ = "assistant_settings"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    provider: Mapped[AssistantProvider] = mapped_column(
        String(20), default=AssistantProvider.ANTHROPIC
    )
    can_read_transactions: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_budgets: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_accounts: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_bills: Mapped[bool] = mapped_column(default=True, server_default=true())


class AssistantAccount(Owned, Base):
    """The user's own key and chosen model at one provider. `base_url` is for a custom server."""

    __tablename__ = "assistant_accounts"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    provider: Mapped[AssistantProvider] = mapped_column(String(20), primary_key=True)
    encrypted_api_key: Mapped[str | None]
    base_url: Mapped[str | None]
    model: Mapped[str | None]
