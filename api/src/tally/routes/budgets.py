import re
from datetime import date
from typing import Annotated

from fastapi import APIRouter
from pydantic import (
    BaseModel,
    BeforeValidator,
    ConfigDict,
    PlainSerializer,
    WithJsonSchema,
)

from tally.clock import month_start, today
from tally.db import DbSession
from tally.routes.deps import AppSettings
from tally.schemas import Money
from tally.services import budgets
from tally.services.budgets import BudgetMonth, BudgetStatus, CategoryBudget

router = APIRouter(prefix="/budgets", tags=["budgets"])

MONTH_PATTERN = r"^(19|20)\d{2}-(0[1-9]|1[0-2])$"


def parse_month(value: object) -> date:
    """Accept "2026-12", or a date from Python code."""
    if isinstance(value, date):
        return month_start(value)
    if isinstance(value, str) and re.fullmatch(MONTH_PATTERN, value, re.ASCII):
        return date.fromisoformat(f"{value}-01")
    raise ValueError('Enter a month like "2026-12".')


Month = Annotated[
    date,
    BeforeValidator(parse_month),
    PlainSerializer(lambda month: month.strftime("%Y-%m"), return_type=str),
    WithJsonSchema({"type": "string", "pattern": MONTH_PATTERN, "examples": ["2026-12"]}),
]


class CategoryBudgetOut(BaseModel):
    category_id: int
    name: str
    group: str
    icon: str
    rollover: bool
    net_spending: Money
    budget: Money | None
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
        budget=row.budget,
        carry=row.carry,
        available=row.available,
        left=row.left,
        status=row.status,
    )


def month_out(result: BudgetMonth) -> BudgetMonthOut:
    return BudgetMonthOut(
        month=result.month,
        available=result.available,
        net_spending=result.net_spending,
        left=result.left,
        unbudgeted_spending=result.unbudgeted_spending,
        categories=[category_out(row) for row in result.categories],
    )


@router.get("")
def read_budgets(
    db: DbSession, settings: AppSettings, month: Month | None = None
) -> BudgetMonthOut:
    return month_out(budgets.read_month(db, month or month_start(today(settings))))


@router.put("/{category_id}")
def set_budget(category_id: int, body: BudgetEdit, db: DbSession) -> BudgetMonthOut:
    budgets.set_budget(db, category_id, body.month, body.amount)
    db.commit()
    return month_out(budgets.read_month(db, body.month))
