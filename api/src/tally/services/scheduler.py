import logging
from collections.abc import Callable, Sequence
from datetime import UTC, date
from functools import partial

from apscheduler.schedulers.background import (  # type: ignore[import-untyped]
    BackgroundScheduler,
)

from tally.clock import today, utc_now
from tally.config import Settings
from tally.db import get_session_factory
from tally.errors import TallyError
from tally.plaid.sync import sync_due_items
from tally.recurring.service import refresh_missed, refresh_recurring
from tally.services.locks import sync_lock

logger = logging.getLogger(__name__)

CHECK_MINUTES = 15

# A job decides for itself whether its work is overdue, and returns quickly when it is not.
Job = Callable[[], None]


def plaid_jobs(settings: Settings) -> list[Job]:
    return [partial(sync_due_items, settings)] if settings.plaid_configured else []


def recurring_job(settings: Settings) -> Job:
    """Refresh recurring series once a day, because bills go overdue even when nothing syncs.

    It also catches up on edits made while a sync was running.
    """
    refreshed_on: date | None = None

    def refresh() -> None:
        nonlocal refreshed_on
        day = today(settings)
        if day == refreshed_on and not refresh_missed.is_set():
            return
        with sync_lock(), get_session_factory()() as db:
            # Cleared first, so that an edit made during the refresh sets it again.
            refresh_missed.clear()
            refreshed_on = None
            refresh_recurring(db, day)
            db.commit()
        refreshed_on = day

    return refresh


def run_jobs(jobs: Sequence[Job]) -> None:
    """Run each job in turn. One failure does not stop the rest."""
    for job in jobs:
        try:
            job()
        except TallyError as error:
            logger.warning("Scheduled job skipped: %s", error)
        except Exception as error:
            # Database errors can quote financial data, so only the type is logged.
            logger.error("Scheduled job failed: %s", type(error).__name__)


def start_scheduler(jobs: Sequence[Job]) -> BackgroundScheduler:
    """Check for overdue work now and every 15 minutes. The caller shuts it down."""
    scheduler = BackgroundScheduler(timezone=UTC)
    scheduler.add_job(
        run_jobs,
        "interval",
        args=[jobs],
        minutes=CHECK_MINUTES,
        next_run_time=utc_now(),
        max_instances=1,
        coalesce=True,
        # Run late checks instead of dropping them, so a Mac that was asleep catches up.
        misfire_grace_time=None,
    )
    scheduler.start()
    return scheduler
