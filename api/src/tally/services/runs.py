"""The log of syncs, imports, and backups, and the rules for when the next one is due."""

import logging
from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.models import PlaidItem, SyncRun, Transaction
from tally.models.enums import ItemStatus, RunKind, RunStatus

logger = logging.getLogger(__name__)

RUN_EVERY = timedelta(days=1)
RETRY_AFTER = timedelta(hours=1)
# A run still open after this long lost its database connection before it could record a failure.
ABANDONED_AFTER = timedelta(hours=2)
UNFINISHED = "Tally stopped before this finished."


def start_run(db: Session, kind: RunKind, plaid_item_id: int | None = None) -> SyncRun:
    """Open a new run and close any abandoned one like it."""
    fail_unfinished_runs(db, kind, plaid_item_id)
    run = SyncRun(
        kind=kind, plaid_item_id=plaid_item_id, status=RunStatus.RUNNING, started_at=utc_now()
    )
    db.add(run)
    db.flush()
    return run


def finish_run(run: SyncRun, added: int = 0, modified: int = 0, removed: int = 0) -> None:
    run.status = RunStatus.SUCCEEDED
    run.finished_at = utc_now()
    run.error = None
    run.added, run.modified, run.removed = added, modified, removed


def fail_run(run: SyncRun, error: str) -> None:
    """Record a failure. `error` is shown to the user, so it must never hold secrets."""
    run.status = RunStatus.FAILED
    run.finished_at = utc_now()
    run.error = error


def fail_unfinished_runs(
    db: Session, kind: RunKind | None = None, plaid_item_id: int | None = None
) -> None:
    """Close runs that never finished: all of them at startup, or one kind before a new run."""
    query = update(SyncRun).where(SyncRun.status == RunStatus.RUNNING)
    if kind is not None:
        query = query.where(
            SyncRun.kind == kind, SyncRun.plaid_item_id.is_not_distinct_from(plaid_item_id)
        )
    closed = db.scalars(
        query.values(status=RunStatus.FAILED, finished_at=utc_now(), error=UNFINISHED).returning(
            SyncRun.id
        )
    ).all()
    if closed:
        logger.warning("Marked %d unfinished runs as failed", len(closed))


def latest_run(db: Session, kind: RunKind, plaid_item_id: int | None = None) -> SyncRun | None:
    query = select(SyncRun).where(SyncRun.kind == kind).order_by(SyncRun.id.desc()).limit(1)
    if plaid_item_id is not None:
        query = query.where(SyncRun.plaid_item_id == plaid_item_id)
    return db.scalar(query)


def recent_runs(db: Session, limit: int, kind: RunKind | None = None) -> Sequence[SyncRun]:
    chosen = SyncRun.kind == kind if kind is not None else SyncRun.kind != RunKind.BACKUP
    query = select(SyncRun).where(chosen).order_by(SyncRun.id.desc()).limit(limit)
    return db.scalars(query).all()


def undoable_run_ids(db: Session, run_ids: Sequence[int]) -> set[int]:
    """Which of these runs are imports that still have transactions."""
    rows = db.scalars(
        select(Transaction.import_run_id).where(Transaction.import_run_id.in_(run_ids)).distinct()
    )
    return {run_id for run_id in rows if run_id is not None}


def is_due(latest: SyncRun | None, now: datetime) -> bool:
    """Work is due a day after it last succeeded, or an hour after it last failed."""
    if latest is None:
        return True
    match latest.status:
        case RunStatus.SUCCEEDED:
            return now - latest.started_at >= RUN_EVERY
        case RunStatus.FAILED:
            return now - latest.started_at >= RETRY_AFTER
        case _:
            return now - latest.started_at >= ABANDONED_AFTER


def due_item_ids(db: Session, now: datetime) -> list[int]:
    """Banks to sync now. A new bank stays due until Plaid has sent its full history."""
    items = db.scalars(
        select(PlaidItem)
        .where(PlaidItem.removed_at.is_(None), PlaidItem.status != ItemStatus.LOGIN_REQUIRED)
        .order_by(PlaidItem.id)
    ).all()
    due = []
    for item in items:
        latest = latest_run(db, RunKind.PLAID, item.id)
        loading = latest is not None and (
            latest.status == RunStatus.SUCCEEDED and not item.history_complete
        )
        if loading or is_due(latest, now):
            due.append(item.id)
    return due
