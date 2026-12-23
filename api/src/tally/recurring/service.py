from contextlib import suppress
from datetime import date

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from tally.errors import ConflictError, NotFoundError
from tally.models import RecurringSeries, Transaction
from tally.models.enums import CategoryKind, SeriesStatus
from tally.recurring.detect import detect_recurring
from tally.recurring.types import Charge, DetectedSeries
from tally.services.locks import sync_lock
from tally.services.reporting import reporting_lines


def load_charges(db: Session) -> list[Charge]:
    """Money out that is not a transfer. A split transaction is one charge at its full amount."""
    lines = reporting_lines()
    counted = select(lines.c.transaction_id).where(lines.c.kind != CategoryKind.TRANSFER)
    rows = db.execute(
        select(
            Transaction.id,
            Transaction.merchant,
            Transaction.description,
            Transaction.effective_date,
            Transaction.amount,
        ).where(Transaction.amount < 0, Transaction.id.in_(counted))
    )
    return [
        Charge(id=id_, merchant=merchant or description, date=day, amount=amount)
        for id_, merchant, description, day, amount in rows
    ]


def update_series(series: RecurringSeries, found: DetectedSeries) -> None:
    """Copy what was detected. `dismissed` belongs to the user and is left alone."""
    change = found.price_changes[-1] if found.price_changes else None
    series.merchant = found.merchant
    series.expected_amount = found.expected_amount
    series.previous_amount = change.old_amount if change else None
    series.price_changed_on = change.date if change else None
    series.last_date = found.last_date
    series.next_date = found.next_date
    series.confidence = found.confidence
    series.status = SeriesStatus.ACTIVE if found.active else SeriesStatus.ENDED


def refresh_recurring(db: Session, today: date) -> None:
    """Recalculate all series from full history. The caller holds the sync lock and commits."""
    db.flush()
    existing = {
        (series.merchant_key, series.cadence): series
        for series in db.scalars(select(RecurringSeries))
    }
    detected = detect_recurring(load_charges(db), today)
    series_of_charge: dict[int, int] = {}
    for found in detected:
        series = existing.pop((found.merchant_key, found.cadence), None)
        if series is None:
            series = RecurringSeries(merchant_key=found.merchant_key, cadence=found.cadence)
            db.add(series)
        update_series(series, found)
        db.flush()
        series_of_charge.update(dict.fromkeys(found.charge_ids, series.id))
    for vanished in existing.values():
        vanished.status = SeriesStatus.ENDED

    linked = or_(Transaction.recurring_series_id.is_not(None), Transaction.id.in_(series_of_charge))
    for transaction in db.scalars(select(Transaction).where(linked)):
        transaction.recurring_series_id = series_of_charge.get(transaction.id)
    db.flush()


def refresh_unless_syncing(db: Session, today: date) -> None:
    """Refresh after an edit, then commit. A running sync does its own refresh at the end."""
    with suppress(ConflictError), sync_lock():
        refresh_recurring(db, today)
        db.commit()


def list_series(db: Session) -> list[RecurringSeries]:
    """Active series first, then by next date."""
    series = db.scalars(select(RecurringSeries))
    return sorted(
        series, key=lambda s: (s.status != SeriesStatus.ACTIVE, s.next_date, s.merchant_key, s.id)
    )


def set_dismissed(db: Session, series_id: int, dismissed: bool) -> RecurringSeries:
    series = db.get(RecurringSeries, series_id)
    if series is None:
        raise NotFoundError("That recurring charge no longer exists.")
    series.dismissed = dismissed
    db.flush()
    return series
