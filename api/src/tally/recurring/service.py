import logging
from collections import Counter
from collections.abc import Collection
from datetime import date
from threading import Event

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from tally.errors import BusyError, NotFoundError
from tally.models import RecurringSeries, Transaction
from tally.models.enums import Cadence, CategoryKind, SeriesStatus
from tally.recurring.detect import detect_recurring
from tally.recurring.types import Charge, DetectedSeries
from tally.services.locks import sync_lock
from tally.services.reporting import reporting_lines

logger = logging.getLogger(__name__)

# Set when an edit could not refresh the series. The scheduler then does it soon after.
refresh_missed = Event()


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


def take_renamed(
    existing: dict[tuple[str, Cadence], RecurringSeries],
    found: DetectedSeries,
    linked_to: dict[int, int | None],
) -> RecurringSeries | None:
    """Reuse the series whose charges are mostly in this one, and give it its new key.

    Older history can reveal an earlier spelling of the merchant. Without this, a dismissed
    charge would come back as a new one.
    """
    shared = Counter(linked_to.get(charge_id) for charge_id in found.charge_ids)
    held = Counter(linked_to.values())
    candidates = [
        key
        for key, series in existing.items()
        if series.cadence == found.cadence and shared[series.id] * 2 > held[series.id]
    ]
    if not candidates:
        return None
    series = existing.pop(max(candidates, key=lambda key: shared[existing[key].id]))
    series.merchant_key = found.merchant_key
    return series


def refresh_recurring(db: Session, today: date, orphans: Collection[int] = ()) -> None:
    """Recalculate all series from full history. The caller holds the sync lock and commits.

    `orphans` are series whose charges were just deleted. They go too if no longer found, unless
    the user dismissed them.
    """
    db.flush()
    existing = {
        (series.merchant_key, series.cadence): series
        for series in db.scalars(select(RecurringSeries))
    }
    links = select(Transaction.id, Transaction.recurring_series_id)
    linked_to = {
        id_: series_id
        for id_, series_id in db.execute(links.where(Transaction.recurring_series_id.is_not(None)))
    }
    detected = detect_recurring(load_charges(db), today)
    matched = [
        (found, existing.pop((found.merchant_key, found.cadence), None)) for found in detected
    ]
    series_of_charge: dict[int, int] = {}
    for found, exact in matched:
        series = exact or take_renamed(existing, found, linked_to)
        if series is None:
            series = RecurringSeries(merchant_key=found.merchant_key, cadence=found.cadence)
            db.add(series)
        update_series(series, found)
        db.flush()
        series_of_charge.update(dict.fromkeys(found.charge_ids, series.id))
    for vanished in existing.values():
        vanished.status = SeriesStatus.ENDED
    logger.info(
        "Recurring refresh: %d series found, %d active, %d no longer found",
        len(matched),
        sum(found.active for found in detected),
        len(existing),
    )

    linked = or_(Transaction.recurring_series_id.is_not(None), Transaction.id.in_(series_of_charge))
    for transaction in db.scalars(select(Transaction).where(linked)):
        transaction.recurring_series_id = series_of_charge.get(transaction.id)
    db.flush()
    for vanished in existing.values():
        if vanished.id in orphans and not vanished.dismissed:
            db.delete(vanished)
    db.flush()


def refresh_unless_syncing(db: Session, today: date) -> None:
    """Refresh after an edit, then commit. During a sync, leave it to the scheduler."""
    try:
        with sync_lock():
            refresh_recurring(db, today)
            db.commit()
    except BusyError:
        # The sync may fail, or may already have read the charges.
        refresh_missed.set()
        logger.info("Recurring refresh postponed until the current job ends")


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
