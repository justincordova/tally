from sqlalchemy import CheckConstraint, String, true
from sqlalchemy.orm import Mapped, mapped_column

from tally.models.base import Base
from tally.models.enums import AssistantProvider


class AssistantSettings(Base):
    """Which provider answers, and which areas of Tally the assistant may read."""

    __tablename__ = "assistant_settings"
    __table_args__ = (CheckConstraint("id = 1", name="single_row"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False, default=1)
    provider: Mapped[AssistantProvider] = mapped_column(
        String(20), default=AssistantProvider.ANTHROPIC
    )
    can_read_transactions: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_budgets: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_accounts: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_bills: Mapped[bool] = mapped_column(default=True, server_default=true())


class AssistantAccount(Base):
    """The user's own key and chosen model at one provider. `base_url` is for a custom server."""

    __tablename__ = "assistant_accounts"

    provider: Mapped[AssistantProvider] = mapped_column(String(20), primary_key=True)
    encrypted_api_key: Mapped[str | None]
    base_url: Mapped[str | None]
    model: Mapped[str | None]
