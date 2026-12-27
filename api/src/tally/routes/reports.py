from typing import Annotated

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field

from tally.clock import today
from tally.db import DbSession
from tally.routes.deps import AppSettings
from tally.routes.transactions import CategoryRef
from tally.schemas import Money, Month
from tally.services import reports

router = APIRouter(prefix="/reports", tags=["reports"])


class SpendingRowOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    category: CategoryRef | None
    amounts: list[Money] = Field(description="One for each of the report's months.")
    total: Money
    average: Money | None = Field(description="Per finished month since the first transaction.")


class SpendingReportOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    months: list[Month]
    rows: list[SpendingRowOut] = Field(
        description="Largest first. No category means uncategorized."
    )
    spending: SpendingRowOut
    income: SpendingRowOut


@router.get("/spending")
def read_spending(
    from_month: Annotated[Month, Query(alias="from")],
    to_month: Annotated[Month, Query(alias="to")],
    db: DbSession,
    settings: AppSettings,
) -> SpendingReportOut:
    """Net spending by category for each month, without transfers."""
    report = reports.spending_report(db, from_month, to_month, today(settings))
    return SpendingReportOut.model_validate(report)
