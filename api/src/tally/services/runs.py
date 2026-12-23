"""The log of syncs, imports, and backups, and the rules for when the next one is due."""

from collections.abc import Sequence
from datetime import datetime, timedelta

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.models import PlaidItem, SyncRun
from tally.models.enums import ItemStatus, RunKind, RunStatus

RUN_EVERY = timedelta(days=1)
RETRY_AFTER = timedelta(hours=1)


def start_run(db: Session, kind: RunKind, plaid_item_id: int | None = None) -> SyncRun:
    run = SyncRun(
        kind=kind, plaid_item_id=plaid_item_id, status=RunStatus.RUNNING, started_at=utc_now()
    )
    db.add(run)
    db.flush()
    return run


def finish_run(run: SyncRun, added: int = 0, modified: int = 0, removed: int = 0) -> None:
    run.status = RunStatus.SUCCEEDED
    run.finished_at = utc_now()
    run.added, run.modified, run.removed = added, modified, removed


def fail_run(run: SyncRun, error: str) -> None:
    """Record a failure. `error` is shown to the user, so it must never hold secrets."""
    run.status = RunStatus.FAILED
    run.finished_at = utc_now()
    run.error = error


def fail_unfinished_runs(db: Session) -> None:
    """Close runs that a crash left open. Call at startup, before any new run begins."""
    db.execute(
        update(SyncRun)
        .where(SyncRun.status == RunStatus.RUNNING)
        .values(
            status=RunStatus.FAILED,
            finished_at=utc_now(),
            error="Tally stopped before this finished.",
        )
    )


def latest_run(db: Session, kind: RunKind, plaid_item_id: int | None = None) -> SyncRun | None:
    query = select(SyncRun).where(SyncRun.kind == kind).order_by(SyncRun.id.desc()).limit(1)
    if plaid_item_id is not None:
        query = query.where(SyncRun.plaid_item_id == plaid_item_id)
    return db.scalar(query)


def recent_runs(db: Session, limit: int) -> Sequence[SyncRun]:
    return db.scalars(select(SyncRun).order_by(SyncRun.id.desc()).limit(limit)).all()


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
            return False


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
