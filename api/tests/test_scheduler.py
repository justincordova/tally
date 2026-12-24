import threading
from datetime import UTC, datetime, timedelta
from io import StringIO

import pytest
from fake_plaid import FakePlaid, make_item, make_settings
from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.config import AppMode, get_settings
from tally.models import SyncRun
from tally.models.enums import ItemStatus, RunKind, RunStatus
from tally.plaid import sync
from tally.plaid.client import get_client
from tally.recurring.service import refresh_missed
from tally.services import runs
from tally.services import scheduler as scheduler_module
from tally.services.locks import sync_lock
from tally.services.scheduler import plaid_jobs, recurring_job, run_jobs, start_scheduler

NOW = datetime(2026, 12, 23, 12, tzinfo=UTC)


def past_run(status: RunStatus, age: timedelta, item_id: int | None = None) -> SyncRun:
    return SyncRun(kind=RunKind.PLAID, plaid_item_id=item_id, status=status, started_at=NOW - age)


@pytest.mark.parametrize(
    ("status", "age", "due"),
    [
        (RunStatus.SUCCEEDED, timedelta(hours=23), False),
        (RunStatus.SUCCEEDED, timedelta(hours=24), True),
        (RunStatus.FAILED, timedelta(minutes=59), False),
        (RunStatus.FAILED, timedelta(minutes=60), True),
        (RunStatus.RUNNING, timedelta(minutes=119), False),
        (RunStatus.RUNNING, timedelta(hours=2), True),
    ],
)
def test_work_is_daily_and_failures_wait_an_hour(
    status: RunStatus, age: timedelta, due: bool
) -> None:
    assert runs.is_due(past_run(status, age), NOW) is due


def test_work_that_never_ran_is_due() -> None:
    assert runs.is_due(None, NOW)


@pytest.mark.parametrize(
    ("status", "minutes", "history_complete", "due"),
    [
        (RunStatus.SUCCEEDED, 15, False, True),
        (RunStatus.SUCCEEDED, 15, True, False),
        (RunStatus.FAILED, 15, False, False),
        (RunStatus.RUNNING, 15, False, False),
    ],
)
def test_new_bank_stays_due_until_history_is_complete(
    db: Session, status: RunStatus, minutes: int, history_complete: bool, due: bool
) -> None:
    item = make_item(db, history_complete=history_complete)
    db.add(past_run(status, timedelta(minutes=minutes), item.id))
    db.flush()
    assert runs.due_item_ids(db, NOW) == ([item.id] if due else [])


def test_banks_that_need_a_login_or_were_removed_are_skipped(db: Session) -> None:
    make_item(db, "locked", status=ItemStatus.LOGIN_REQUIRED)
    make_item(db, "gone", status=ItemStatus.REMOVED, removed_at=NOW)
    failed = make_item(db, "failed", status=ItemStatus.ERROR)
    assert runs.due_item_ids(db, NOW) == [failed.id]


def test_startup_fails_only_unfinished_runs(db: Session) -> None:
    db.add_all(
        [
            past_run(RunStatus.RUNNING, timedelta(hours=2)),
            past_run(RunStatus.SUCCEEDED, timedelta(hours=3)),
        ]
    )
    db.flush()
    runs.fail_unfinished_runs(db)
    unfinished, finished = db.scalars(select(SyncRun).order_by(SyncRun.id))
    assert (unfinished.status, finished.status) == (RunStatus.FAILED, RunStatus.SUCCEEDED)
    assert unfinished.finished_at is not None
    assert finished.error is None


def test_due_check_syncs_only_due_banks(db: Session, monkeypatch: pytest.MonkeyPatch) -> None:
    due = make_item(db, "due")
    recent = make_item(db, "recent", history_complete=True)
    recent_run = runs.start_run(db, RunKind.PLAID, recent.id)
    runs.finish_run(recent_run)
    db.commit()
    fake = FakePlaid()
    monkeypatch.setattr(sync, "get_client", lambda: fake)
    sync.sync_due_items(make_settings())
    latest = runs.latest_run(db, RunKind.PLAID)
    assert latest is not None
    assert (latest.plaid_item_id, latest.status) == (due.id, RunStatus.SUCCEEDED)
    assert len(fake.cursors_requested) == 1


def test_plaid_jobs_exist_only_when_plaid_is_configured() -> None:
    assert len(plaid_jobs(make_settings())) == 1
    assert plaid_jobs(make_settings(plaid_secret=None)) == []
    assert plaid_jobs(make_settings(AppMode.DEMO)) == []


def test_failing_job_does_not_stop_the_next_or_log_details(
    logs: StringIO,
) -> None:
    calls = []
    detail = "private detail"

    def fail() -> None:
        raise RuntimeError(detail)

    run_jobs([fail, lambda: calls.append("ran")])
    assert calls == ["ran"]
    assert "RuntimeError" in logs.getvalue()
    assert "Traceback" in logs.getvalue()
    assert detail not in logs.getvalue()


def test_scheduler_checks_at_startup() -> None:
    ran = threading.Event()
    scheduler = start_scheduler([ran.set])
    try:
        assert ran.wait(timeout=5)
        [job] = scheduler.get_jobs()
        assert job.max_instances == 1
        assert job.trigger.interval == timedelta(minutes=15)
    finally:
        scheduler.shutdown()


def test_new_run_closes_an_abandoned_one_of_the_same_kind(db: Session) -> None:
    first, second = make_item(db, "first"), make_item(db, "second")
    abandoned = runs.start_run(db, RunKind.PLAID, first.id)
    other = runs.start_run(db, RunKind.PLAID, second.id)
    current = runs.start_run(db, RunKind.PLAID, first.id)
    db.expire_all()
    assert abandoned.status == RunStatus.FAILED
    assert other.status == current.status == RunStatus.RUNNING


def test_job_that_finds_the_lock_taken_is_only_skipped(db: Session, logs: StringIO) -> None:
    with sync_lock():
        run_jobs([recurring_job(get_settings())])
    assert "INFO tally.services.scheduler" in logs.getvalue()
    assert "skipped" in logs.getvalue()
    assert "ERROR" not in logs.getvalue()


def test_recurring_job_runs_once_a_day_and_retries_a_failure(
    db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    calls = []

    def refresh(*_: object) -> None:
        calls.append(1)
        if len(calls) == 1:
            raise RuntimeError

    monkeypatch.setattr(scheduler_module, "refresh_recurring", refresh)
    refresh_missed.clear()
    job = recurring_job(get_settings())
    for _ in range(3):
        run_jobs([job])
    assert len(calls) == 2


def test_missing_client_is_logged_with_a_traceback(
    db: Session, monkeypatch: pytest.MonkeyPatch, logs: StringIO
) -> None:
    make_item(db)
    monkeypatch.setattr(sync, "get_client", get_client)
    run_jobs(plaid_jobs(make_settings()))
    assert "Scheduled sync_due_items failed" in logs.getvalue()
    assert "ConflictError: Banks cannot be linked in demo mode." in logs.getvalue()
