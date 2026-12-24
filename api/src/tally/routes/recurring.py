from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, computed_field

from tally.db import DbSession
from tally.models.enums import Cadence, SeriesStatus
from tally.recurring import service
from tally.recurring.schedule import monthly_cost
from tally.schemas import Money

router = APIRouter(prefix="/recurring", tags=["recurring"])


class SeriesOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    merchant: str
    cadence: Cadence
    expected_amount: Money
    previous_amount: Money | None
    price_changed_on: date | None
    last_date: date
    next_date: date
    confidence: float
    status: SeriesStatus
    dismissed: bool

    @computed_field(description="What it comes to in an average month.")  # type: ignore[prop-decorator]
    @property
    def monthly_amount(self) -> Money:
        return monthly_cost(self.expected_amount, self.cadence)


class SeriesEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dismissed: bool


@router.get("")
def list_recurring(db: DbSession) -> list[SeriesOut]:
    return [SeriesOut.model_validate(series) for series in service.list_series(db)]


@router.patch("/{series_id}")
def update_recurring(series_id: int, body: SeriesEdit, db: DbSession) -> SeriesOut:
    series = service.set_dismissed(db, series_id, body.dismissed)
    db.commit()
    return SeriesOut.model_validate(series)
