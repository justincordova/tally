import logging
from collections import Counter
from collections.abc import Collection
from datetime import date, timedelta
from functools import lru_cache

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from tally.errors import BusyError, NotFoundError
from tally.models import RecurringSeries, Transaction
from tally.models.enums import Cadence, CategoryKind, SeriesStatus
from tally.ownership import owner_of
from tally.recurring.detect import RULES, detect_recurring
from tally.recurring.types import Charge, DetectedSeries
from tally.services.locks import sync_lock
from tally.services.reporting import reporting_lines

logger = logging.getLogger(__name__)

# Users with an edit that is not yet reflected in their series.
refresh_missed: set[int] = set()

# Longer cadences take so long to recognize that finding one says nothing about when it began.
NEW_CADENCES = (Cadence.WEEKLY, Cadence.MONTHLY)
CHARGES_NEEDED = {rule.cadence: rule.min_charges for rule in RULES}
# A charge that was already there when an account's history begins is old, not new.
HISTORY_BEFORE_NEW = timedelta(days=45)
SHOWN_AS_NEW = timedelta(days=30)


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
        )
        .where(Transaction.amount < 0, Transaction.id.in_(counted))
        .order_by(Transaction.id)
    )
    return [
        Charge(id=id_, merchant=merchant or description, date=day, amount=amount)
        for id_, merchant, description, day, amount in rows
    ]


@lru_cache(maxsize=8)
def detect_unless_unchanged(charges: tuple[Charge, ...], today: date) -> list[DetectedSeries]:
    """Most edits don't touch what detection looks at, so it can reuse its last answer."""
    return detect_recurring(charges, today)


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
    detected = detect_unless_unchanged(tuple(load_charges(db)), today)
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
    """Refresh after an edit, then commit. While another job runs, leave it for later.

    Another edit's refresh picks it up as soon as it ends, and the scheduler does after a sync.
    """
    user_id = owner_of(db)
    # Set before trying the lock, so that whoever holds it can't finish without noticing.
    refresh_missed.add(user_id)
    while user_id in refresh_missed:
        try:
            with sync_lock(user_id):
                refresh_missed.discard(user_id)
                refresh_recurring(db, today)
                db.commit()
        except BusyError:
            logger.info("Recurring refresh postponed until the current job ends")
            return
        except Exception:
            refresh_missed.add(user_id)
            raise
        # A second round must not reuse what the first one loaded.
        db.expire_all()


def list_series(db: Session) -> list[RecurringSeries]:
    """Active series first, then by next date."""
    series = db.scalars(select(RecurringSeries))
    return sorted(
        series, key=lambda s: (s.status != SeriesStatus.ACTIVE, s.next_date, s.merchant_key, s.id)
    )


def found_dates(db: Session) -> dict[int, date]:
    """When each weekly or monthly series that began during the known history became clear.

    That is the day of its first charge that made a pattern, so it doesn't move when the series is
    recalculated or an older file is imported.
    """
    began = (
        select(Transaction.account_id, func.min(Transaction.effective_date).label("day"))
        .where(Transaction.removed_at.is_(None))
        .group_by(Transaction.account_id)
        .subquery()
    )
    rows = db.execute(
        select(
            RecurringSeries.id,
            RecurringSeries.cadence,
            func.array_agg(Transaction.effective_date),
            func.min(began.c.day),
        )
        .join(Transaction, Transaction.recurring_series_id == RecurringSeries.id)
        .join(began, began.c.account_id == Transaction.account_id)
        .where(RecurringSeries.cadence.in_(NEW_CADENCES))
        .group_by(RecurringSeries.id)
    )
    found = {}
    for series_id, cadence, days, history_began in rows:
        needed = CHARGES_NEEDED[cadence]
        dates = sorted(days)
        if len(dates) >= needed and dates[0] - history_began >= HISTORY_BEFORE_NEW:
            found[series_id] = dates[needed - 1]
    return found


def find_new(db: Session, today: date) -> set[int]:
    """Series recognized in the last month."""
    return {id_ for id_, day in found_dates(db).items() if day > today - SHOWN_AS_NEW}


def set_dismissed(db: Session, series_id: int, dismissed: bool) -> RecurringSeries:
    series = db.get(RecurringSeries, series_id)
    if series is None:
        raise NotFoundError("That recurring charge no longer exists.")
    series.dismissed = dismissed
    db.flush()
    return series
