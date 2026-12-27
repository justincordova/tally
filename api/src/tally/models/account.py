from datetime import date, datetime
from typing import Any

from sqlalchemy import ForeignKey, String, UniqueConstraint
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tally.models.base import Base, CreatedAt, Money, PrimaryKey
from tally.models.enums import AccountType, ItemStatus
from tally.ownership import Owned


class PlaidItem(Owned, Base):
    """One bank login. Rows are never deleted because each one may have used a Trial slot."""

    __tablename__ = "plaid_items"

    id: Mapped[PrimaryKey]
    # Empty once its user deleted their account.
    user_id: Mapped[int | None] = mapped_column(  # type: ignore[assignment]
        ForeignKey("users.id"), index=True
    )
    provider_item_id: Mapped[str] = mapped_column(unique=True)
    encrypted_access_token: Mapped[str]
    institution_id: Mapped[str | None]
    institution_name: Mapped[str]
    cursor: Mapped[str | None]
    status: Mapped[ItemStatus] = mapped_column(String(20), default=ItemStatus.ACTIVE)
    history_complete: Mapped[bool] = mapped_column(default=False)
    last_synced_at: Mapped[datetime | None]
    removed_at: Mapped[datetime | None]
    created_at: Mapped[CreatedAt]

    accounts: Mapped[list[Account]] = relationship(back_populates="item")


class Account(Owned, Base):
    __tablename__ = "accounts"

    id: Mapped[PrimaryKey]
    plaid_item_id: Mapped[int | None] = mapped_column(ForeignKey("plaid_items.id"), index=True)
    provider_account_id: Mapped[str | None] = mapped_column(unique=True)
    name: Mapped[str]
    mask: Mapped[str | None]
    type: Mapped[AccountType] = mapped_column(String(20))
    subtype: Mapped[str | None]
    currency: Mapped[str] = mapped_column(String(10), default="USD")
    current_balance: Mapped[Money | None]
    csv_mapping: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
    hidden: Mapped[bool] = mapped_column(default=False)
    closed_at: Mapped[date | None]
    created_at: Mapped[CreatedAt]

    item: Mapped[PlaidItem | None] = relationship(back_populates="accounts")


class BalanceSnapshot(Owned, Base):
    __tablename__ = "balance_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "date"),)

    id: Mapped[PrimaryKey]
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"))
    date: Mapped[date]
    balance: Mapped[Money]
