from datetime import date
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from tally.clock import month_start, today
from tally.db import DbSession
from tally.models.enums import Cadence
from tally.routes.budgets import CategoryBudgetOut, category_out
from tally.routes.deps import AppSettings
from tally.schemas import Money, Month
from tally.services import dashboard

router = APIRouter(prefix="/dashboard", tags=["dashboard"])


class FromService(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class DaySpendingOut(FromService):
    date: date
    amount: Money
    budgeted: Money | None
    expected: Money | None


class DueBillOut(FromService):
    series_id: int
    merchant: str
    expected_on: date
    date: date
    amount: Money
    overdue: bool


class CategoryAheadOut(FromService):
    type: Literal["category_ahead"]
    category_id: int
    category: str
    spent: Money
    spent_last_month: Money
    difference: Money


class PriceIncreaseOut(FromService):
    type: Literal["price_increase"]
    series_id: int
    merchant: str
    old_amount: Money
    new_amount: Money
    date: date


class NewRecurringOut(FromService):
    type: Literal["new_recurring"]
    series_id: int
    merchant: str
    amount: Money
    cadence: Cadence


class ToReviewOut(FromService):
    type: Literal["to_review"]
    count: int


ChangeOut = Annotated[
    CategoryAheadOut | PriceIncreaseOut | NewRecurringOut | ToReviewOut, Field(discriminator="type")
]


class MonthFlowOut(FromService):
    month: Month
    income: Money
    spending: Money
    net: Money


class NetWorthPointOut(FromService):
    date: date
    amount: Money


class DashboardOut(BaseModel):
    """Pace is null outside the current month. All budget figures are null without budgets."""

    month: Month
    today: date
    is_current: bool
    net_spending: Money
    unbudgeted_spending: Money
    available: Money | None
    budgeted_spending: Money | None
    left_to_spend: Money | None
    left_after_bills: Money | None = Field(
        description="What stays once the bills still due in budgeted categories are paid."
    )
    expected_pace: Money | None
    pace_difference: Money | None
    daily: list[DaySpendingOut]
    bills_due: list[DueBillOut]
    changes: list[ChangeOut]
    closest_budgets: list[CategoryBudgetOut]
    cash_flow: list[MonthFlowOut]
    net_worth: Money | None
    net_worth_history: list[NetWorthPointOut]
    net_worth_added: Money = Field(
        description="The part of its change that is only from accounts added since it began."
    )


@router.get("")
def read_dashboard(
    db: DbSession, settings: AppSettings, month: Month | None = None
) -> DashboardOut:
    now = today(settings)
    result = dashboard.read_dashboard(db, month or month_start(now), now)
    values = {name: getattr(result, name) for name in DashboardOut.model_fields}
    values["closest_budgets"] = [category_out(row) for row in result.closest_budgets]
    return DashboardOut.model_validate(values)
