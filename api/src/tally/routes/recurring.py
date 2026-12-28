from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, computed_field

from tally.clock import today
from tally.db import DbSession
from tally.models import RecurringSeries
from tally.models.enums import Cadence, SeriesStatus
from tally.ownership import owner_of
from tally.recurring import service
from tally.recurring.schedule import monthly_cost
from tally.routes.deps import AppSettings
from tally.schemas import Money
from tally.services.locks import sync_lock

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
    status: SeriesStatus
    dismissed: bool
    manual: bool = Field(description="Set up by the user instead of found by Tally.")
    is_new: bool = Field(
        default=False, description="True for a month after a new charge starts to repeat."
    )

    @computed_field(description="What it comes to in an average month.")  # type: ignore[prop-decorator]
    @property
    def monthly_amount(self) -> Money:
        return monthly_cost(self.expected_amount, self.cadence)


class SeriesPlan(BaseModel):
    """What the user says about a bill. This replaces what Tally found or an earlier choice."""

    model_config = ConfigDict(extra="forbid")

    cadence: Cadence
    amount: Money = Field(description="What each charge costs, below zero.")
    next_date: date


class SeriesCreate(SeriesPlan):
    transaction_id: int


class SeriesEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")

    dismissed: bool


def series_out(series: RecurringSeries, new: set[int]) -> SeriesOut:
    return SeriesOut.model_validate(series).model_copy(update={"is_new": series.id in new})


@router.get("")
def list_recurring(db: DbSession, settings: AppSettings) -> list[SeriesOut]:
    new = service.find_new(db, today(settings))
    return [series_out(series, new) for series in service.list_series(db)]


@router.patch("/{series_id}")
def update_recurring(
    series_id: int, body: SeriesEdit, db: DbSession, settings: AppSettings
) -> SeriesOut:
    series = service.set_dismissed(db, series_id, body.dismissed)
    db.commit()
    return series_out(series, service.find_new(db, today(settings)))


@router.post("", status_code=201)
def set_repeating(body: SeriesCreate, db: DbSession, settings: AppSettings) -> SeriesOut:
    now = today(settings)
    with sync_lock(owner_of(db), wait=True):
        series = service.set_repeating(
            db, body.transaction_id, body.cadence, body.amount, body.next_date, now
        )
        db.commit()
    return series_out(series, service.find_new(db, now))


@router.put("/{series_id}")
def edit_recurring(
    series_id: int, body: SeriesPlan, db: DbSession, settings: AppSettings
) -> SeriesOut:
    now = today(settings)
    with sync_lock(owner_of(db), wait=True):
        series = service.edit_series(db, series_id, body.cadence, body.amount, body.next_date, now)
        db.commit()
    return series_out(series, service.find_new(db, now))


@router.delete("/{series_id}", status_code=204)
def stop_repeating(series_id: int, db: DbSession, settings: AppSettings) -> None:
    """Remove a series the user set up. If Tally finds the same bill itself, it is dismissed."""
    with sync_lock(owner_of(db), wait=True):
        service.stop_repeating(db, series_id, today(settings))
        db.commit()
