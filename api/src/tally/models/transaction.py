from datetime import date, datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tally.models.account import Account
from tally.models.base import Base, CreatedAt, Money, PrimaryKey
from tally.models.enums import Cadence, SeriesStatus, TransactionSource
from tally.ownership import Owned


class RecurringSeries(Owned, Base):
    __tablename__ = "recurring_series"
    __table_args__ = (UniqueConstraint("user_id", "merchant_key", "cadence"),)

    id: Mapped[PrimaryKey]
    merchant_key: Mapped[str]
    merchant: Mapped[str]
    cadence: Mapped[Cadence] = mapped_column(String(20))
    expected_amount: Mapped[Money]
    previous_amount: Mapped[Money | None]
    price_changed_on: Mapped[date | None]
    last_date: Mapped[date]
    next_date: Mapped[date]
    confidence: Mapped[float]
    status: Mapped[SeriesStatus] = mapped_column(String(10), default=SeriesStatus.ACTIVE)
    dismissed: Mapped[bool] = mapped_column(default=False)
    # Set up by the user. Detection leaves it and its charges alone.
    manual: Mapped[bool] = mapped_column(default=False)


class Transaction(Owned, Base):
    """A bank transaction. Negative amounts are money out; positive amounts are money in."""

    __tablename__ = "transactions"
    __table_args__ = (
        UniqueConstraint("account_id", "csv_fingerprint"),
        Index("ix_transactions_user_id_effective_date_id", "user_id", "effective_date", "id"),
    )

    id: Mapped[PrimaryKey]
    account_id: Mapped[int] = mapped_column(ForeignKey("accounts.id"), index=True)
    source: Mapped[TransactionSource] = mapped_column(String(10))

    # Original: written only by a sync or an import.
    provider_transaction_id: Mapped[str | None] = mapped_column(unique=True)
    pending_transaction_id: Mapped[str | None] = mapped_column(index=True)
    posted_date: Mapped[date]
    authorized_date: Mapped[date | None]
    amount: Mapped[Money]
    description: Mapped[str]
    merchant: Mapped[str | None]
    plaid_category: Mapped[str | None]
    pending: Mapped[bool] = mapped_column(default=False)

    # User: a sync changes these only for the pending and amount-change rules in SPEC.md.
    user_category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), index=True)
    notes: Mapped[str] = mapped_column(default="")
    excluded: Mapped[bool] = mapped_column(default=False)
    reviewed_at: Mapped[datetime | None]
    # History that arrived already reviewed, so the user hasn't looked at it.
    auto_reviewed: Mapped[bool] = mapped_column(default=False)
    # Counts on this date instead of the bank's, such as rent paid a day early.
    counted_on: Mapped[date | None]

    # Derived: safe to recalculate at any time.
    plaid_category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), index=True)
    rule_category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), index=True)
    recurring_series_id: Mapped[int | None] = mapped_column(
        ForeignKey("recurring_series.id", ondelete="SET NULL"), index=True
    )
    effective_date: Mapped[date]

    csv_fingerprint: Mapped[str | None]
    import_run_id: Mapped[int | None] = mapped_column(ForeignKey("sync_runs.id"), index=True)
    # Added by hand together with a change to the account's balance.
    moved_balance: Mapped[bool] = mapped_column(default=False)
    removed_at: Mapped[datetime | None]
    created_at: Mapped[CreatedAt]

    account: Mapped[Account] = relationship()
    splits: Mapped[list[TransactionSplit]] = relationship(
        back_populates="transaction",
        cascade="all, delete-orphan",
        order_by="TransactionSplit.id",
    )

    @property
    def bank_date(self) -> date:
        return self.authorized_date or self.posted_date

    def set_effective_date(self) -> None:
        self.effective_date = self.counted_on or self.bank_date


class TransactionSplit(Owned, Base):
    __tablename__ = "transaction_splits"
    __table_args__ = (CheckConstraint("amount <> 0", name="amount_nonzero"),)

    id: Mapped[PrimaryKey]
    transaction_id: Mapped[int] = mapped_column(
        ForeignKey("transactions.id", ondelete="CASCADE"), index=True
    )
    category_id: Mapped[int | None] = mapped_column(ForeignKey("categories.id"), index=True)
    amount: Mapped[Money]
    note: Mapped[str] = mapped_column(default="")

    transaction: Mapped[Transaction] = relationship(back_populates="splits")
