import logging
from collections import Counter
from collections.abc import Collection
from datetime import date, timedelta
from decimal import Decimal
from functools import lru_cache

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from tally.errors import BusyError, NotFoundError, TallyError
from tally.models import RecurringSeries, Transaction
from tally.models.enums import Cadence, CategoryKind, SeriesStatus
from tally.ownership import owner_of
from tally.recurring.detect import MAX_PRICE_CHANGE, RULES, detect_recurring
from tally.recurring.merchants import group_by_merchant
from tally.recurring.schedule import advance, on_day, step_back
from tally.recurring.types import Charge, DetectedSeries
from tally.services.locks import sync_lock
from tally.services.reporting import reporting_lines

logger = logging.getLogger(__name__)

# Moving a charge to another month for a budget doesn't change when it repeats.
BANK_DATE = func.coalesce(Transaction.authorized_date, Transaction.posted_date)

# Users with an edit that is not yet reflected in their series.
refresh_missed: set[int] = set()

# Longer cadences take so long to recognize that finding one says nothing about when it began.
NEW_CADENCES = (Cadence.WEEKLY, Cadence.BIWEEKLY, Cadence.MONTHLY)
TOLERANCE = {rule.cadence: rule.tolerance for rule in RULES}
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
            BANK_DATE,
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


def find_charge(
    charges: list[Charge], due: date, amount: Decimal, cadence: Cadence
) -> Charge | None:
    """The charge closest to a due date, if one is near it and costs about the same."""
    tolerance = TOLERANCE[cadence]
    similar = [
        charge
        for charge in charges
        if abs((charge.date - due).days) <= tolerance
        and abs(charge.amount - amount) <= abs(amount) * MAX_PRICE_CHANGE
    ]
    return min(similar, key=lambda charge: (abs((charge.date - due).days), charge.id), default=None)


def follow_manual(
    manual: list[RecurringSeries],
    charges: list[Charge],
    linked_to: dict[int, int | None],
    today: date,
) -> dict[int, int]:
    """Link new charges to the series the user set up, and move their next dates along."""
    if not manual:
        return {}
    taken = {
        charge.id: series.id
        for charge in charges
        for series in manual
        if linked_to.get(charge.id) == series.id
    }
    groups = group_by_merchant(charges).values()
    for series in manual:
        same_merchant = [
            charge
            for group in groups
            if any(taken.get(charge.id) == series.id for charge in group)
            for charge in group
        ]
        while True:
            later = [
                charge
                for charge in same_merchant
                if charge.id not in taken and charge.date > series.last_date
            ]
            found = find_charge(later, series.next_date, series.expected_amount, series.cadence)
            if found is not None:
                taken[found.id] = series.id
                series.last_date = found.date
                series.expected_amount = found.amount
            elif today <= max(
                series.next_date + timedelta(days=TOLERANCE[series.cadence]),
                on_day(series.next_date, 31),
            ):
                break
            # Either it was paid, or its month is over and the next one is what matters.
            series.next_date = advance(series.next_date, series.cadence)
    return taken


def set_repeating(
    db: Session,
    transaction_id: int,
    cadence: Cadence,
    amount: Decimal,
    next_date: date,
    today: date,
) -> RecurringSeries:
    """Make a charge repeat the way the user says. The caller holds the sync lock and commits."""
    transaction = db.get(Transaction, transaction_id)
    if transaction is None:
        raise NotFoundError("That transaction no longer exists.")
    charges = load_charges(db)
    if transaction_id not in {charge.id for charge in charges}:
        raise TallyError("Only spending can be a bill. Transfers and money in can't.")
    if amount >= 0:
        raise TallyError("Enter the amount as money out.")
    if next_date <= transaction.bank_date:
        raise TallyError("Choose a next date after this transaction.")
    series = None
    if transaction.recurring_series_id is not None:
        series = db.get(RecurringSeries, transaction.recurring_series_id)
    if series is None:
        series = RecurringSeries(last_date=transaction.bank_date, confidence=1)
        db.add(series)
    series.manual = True
    # Two bills can come from one merchant, so the key belongs to the transaction.
    series.merchant_key = f"#{transaction_id}"
    series.merchant = transaction.merchant or transaction.description
    series.cadence = cadence
    series.expected_amount = amount
    series.previous_amount = series.price_changed_on = None
    series.next_date = next_date
    series.status = SeriesStatus.ACTIVE
    series.dismissed = False
    db.flush()
    transaction.recurring_series_id = series.id
    link_earlier(db, series, transaction, charges)
    refresh_recurring(db, today)
    return series


def link_earlier(
    db: Session, series: RecurringSeries, transaction: Transaction, charges: list[Charge]
) -> None:
    """Link the same bill's past charges, so that detection doesn't list it a second time."""
    group = next(
        group
        for group in group_by_merchant(charges).values()
        if any(charge.id == transaction.id for charge in group)
    )
    ids = []
    day = transaction.bank_date
    while found := find_charge(
        [charge for charge in group if charge.date < day],
        step_back(day, series.cadence),
        transaction.amount,
        series.cadence,
    ):
        ids.append(found.id)
        day = found.date
    for row in db.scalars(select(Transaction).where(Transaction.id.in_(ids))):
        row.recurring_series_id = series.id


def stop_repeating(db: Session, series_id: int, today: date) -> None:
    """Remove a series the user set up. The caller holds the sync lock and commits."""
    series = db.get(RecurringSeries, series_id)
    if series is None:
        raise NotFoundError("That recurring charge no longer exists.")
    if not series.manual:
        raise TallyError("Tally found this one itself. Mark it as not recurring instead.")
    db.delete(series)
    refresh_recurring(db, today)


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
    every_series = db.scalars(select(RecurringSeries).order_by(RecurringSeries.id)).all()
    existing = {
        (series.merchant_key, series.cadence): series
        for series in every_series
        if not series.manual
    }
    links = select(Transaction.id, Transaction.recurring_series_id)
    linked_to = {
        id_: series_id
        for id_, series_id in db.execute(links.where(Transaction.recurring_series_id.is_not(None)))
    }
    charges = load_charges(db)
    series_of_charge = follow_manual(
        [series for series in every_series if series.manual], charges, linked_to, today
    )
    left = tuple(charge for charge in charges if charge.id not in series_of_charge)
    detected = detect_unless_unchanged(left, today)
    matched = [
        (found, existing.pop((found.merchant_key, found.cadence), None)) for found in detected
    ]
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
    """When each short cadence that began during the known history became clear.

    That is the day of its first charge that made a pattern, so it doesn't move when the series is
    recalculated or an older file is imported.
    """
    began = (
        select(Transaction.account_id, func.min(BANK_DATE).label("day"))
        .where(Transaction.removed_at.is_(None))
        .group_by(Transaction.account_id)
        .subquery()
    )
    rows = db.execute(
        select(
            RecurringSeries.id,
            RecurringSeries.cadence,
            func.array_agg(BANK_DATE),
            func.min(began.c.day),
        )
        .join(Transaction, Transaction.recurring_series_id == RecurringSeries.id)
        .join(began, began.c.account_id == Transaction.account_id)
        .where(RecurringSeries.cadence.in_(NEW_CADENCES), RecurringSeries.manual.is_(False))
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
