from datetime import date

from sqlalchemy import CheckConstraint, ForeignKey, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from tally.models.base import Base, Money, PrimaryKey
from tally.models.enums import CategoryKind, RuleField, RuleMatch
from tally.ownership import Owned


class Category(Owned, Base):
    __tablename__ = "categories"
    __table_args__ = (
        UniqueConstraint("user_id", "name"),
        CheckConstraint(
            "rollover_from IS NULL OR (kind = 'expense' AND EXTRACT(DAY FROM rollover_from) = 1)",
            name="rollover_expense_month",
        ),
    )

    id: Mapped[PrimaryKey]
    name: Mapped[str]
    group: Mapped[str]
    icon: Mapped[str] = mapped_column(default="tag")
    kind: Mapped[CategoryKind] = mapped_column(String(10))
    rollover_from: Mapped[date | None]


class PlaidCategoryMap(Owned, Base):
    __tablename__ = "plaid_category_map"

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), primary_key=True)
    plaid_category: Mapped[str] = mapped_column(primary_key=True)
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), index=True)


class CategoryRule(Owned, Base):
    __tablename__ = "category_rules"

    id: Mapped[PrimaryKey]
    position: Mapped[int] = mapped_column(index=True)
    field: Mapped[RuleField] = mapped_column(String(20))
    match: Mapped[RuleMatch] = mapped_column(String(20))
    value: Mapped[str]
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"), index=True)


class Budget(Owned, Base):
    """A budget amount that applies from `month` until a later row replaces it."""

    __tablename__ = "budgets"
    __table_args__ = (
        UniqueConstraint("category_id", "month"),
        CheckConstraint("amount IS NULL OR amount >= 0", name="amount_not_negative"),
        CheckConstraint("EXTRACT(DAY FROM month) = 1", name="month_first_day"),
    )

    id: Mapped[PrimaryKey]
    category_id: Mapped[int] = mapped_column(ForeignKey("categories.id"))
    month: Mapped[date]
    amount: Mapped[Money | None]
    # Ends a change that was for one month only, by bringing back the amount from before it.
    restores: Mapped[bool] = mapped_column(default=False)
