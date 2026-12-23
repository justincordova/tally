from sqlalchemy import CheckConstraint, String, true
from sqlalchemy.orm import Mapped, mapped_column

from tally.models.base import Base
from tally.models.enums import AssistantModel


class AssistantSettings(Base):
    """The user's own API key, and which areas of Tally the assistant may read."""

    __tablename__ = "assistant_settings"
    __table_args__ = (CheckConstraint("id = 1", name="single_row"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False, default=1)
    encrypted_api_key: Mapped[str | None]
    model: Mapped[AssistantModel] = mapped_column(String(40), default=AssistantModel.SONNET)
    can_read_transactions: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_budgets: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_accounts: Mapped[bool] = mapped_column(default=True, server_default=true())
    can_read_bills: Mapped[bool] = mapped_column(default=True, server_default=true())
