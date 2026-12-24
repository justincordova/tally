from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from tally.clock import month_start, today
from tally.db import DbSession
from tally.routes.deps import AppSettings
from tally.schemas import Money, Month
from tally.services import budgets
from tally.services.budgets import BudgetStatus, CategoryBudget

router = APIRouter(prefix="/budgets", tags=["budgets"])


class CategoryBudgetOut(BaseModel):
    category_id: int
    name: str
    group: str
    icon: str
    rollover: bool
    net_spending: Money
    recent_average: Money | None = Field(
        description="Average spending in up to three earlier months."
    )
    budget: Money | None
    set_this_month: bool = Field(
        description="True if this month has its own saved amount, not an earlier month's."
    )
    carry: Money | None
    available: Money | None
    left: Money | None
    status: BudgetStatus | None


class BudgetMonthOut(BaseModel):
    month: Month
    available: Money
    net_spending: Money
    left: Money
    unbudgeted_spending: Money
    average_income: Money | None = Field(
        description="Average income in up to three earlier finished months."
    )
    categories: list[CategoryBudgetOut]


class BudgetEdit(BaseModel):
    """`amount` applies from `month` on. Null stops the budget."""

    model_config = ConfigDict(extra="forbid")

    month: Month
    amount: Money | None


def category_out(row: CategoryBudget) -> CategoryBudgetOut:
    return CategoryBudgetOut(
        category_id=row.category.id,
        name=row.category.name,
        group=row.category.group,
        icon=row.category.icon,
        rollover=row.category.rollover_from is not None,
        net_spending=row.net_spending,
        recent_average=row.recent_average,
        budget=row.budget,
        set_this_month=row.set_this_month,
        carry=row.carry,
        available=row.available,
        left=row.left,
        status=row.status,
    )


def month_out(db: DbSession, month: date, today: date) -> BudgetMonthOut:
    result = budgets.read_month(db, month, today)
    return BudgetMonthOut(
        month=result.month,
        available=result.available,
        net_spending=result.net_spending,
        left=result.left,
        unbudgeted_spending=result.unbudgeted_spending,
        average_income=budgets.average_income(db, month, today),
        categories=[category_out(row) for row in result.categories],
    )


@router.get("")
def read_budgets(
    db: DbSession, settings: AppSettings, month: Month | None = None
) -> BudgetMonthOut:
    day = today(settings)
    return month_out(db, month or month_start(day), day)


@router.put("/{category_id}")
def set_budget(
    category_id: int, body: BudgetEdit, db: DbSession, settings: AppSettings
) -> BudgetMonthOut:
    budgets.set_budget(db, category_id, body.month, body.amount)
    db.commit()
    return month_out(db, body.month, today(settings))


@router.delete("/{category_id}")
def clear_budget(
    category_id: int, month: Month, db: DbSession, settings: AppSettings
) -> BudgetMonthOut:
    """Remove the month's own amount, so the latest earlier one applies again."""
    budgets.clear_budget(db, category_id, month)
    db.commit()
    return month_out(db, month, today(settings))
