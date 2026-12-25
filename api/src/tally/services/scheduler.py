import logging
from collections.abc import Callable, Sequence
from datetime import UTC, date
from functools import partial

from apscheduler.schedulers.background import (  # type: ignore[import-untyped]
    BackgroundScheduler,
)

from tally.clock import today, utc_now
from tally.config import Settings
from tally.db import user_session
from tally.errors import BusyError
from tally.plaid.sync import sync_due_items
from tally.recurring.service import refresh_missed, refresh_recurring
from tally.services.locks import sync_lock
from tally.services.users import for_each_user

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
    refreshed_on: dict[int, date] = {}

    def refresh_user(user_id: int) -> None:
        day = today(settings)
        if refreshed_on.get(user_id) == day and user_id not in refresh_missed:
            return
        with sync_lock(user_id), user_session(user_id) as db:
            # Cleared first, so that an edit made during the refresh sets it again.
            refresh_missed.discard(user_id)
            refreshed_on.pop(user_id, None)
            refresh_recurring(db, day)
            db.commit()
        refreshed_on[user_id] = day

    def refresh() -> None:
        for_each_user("Recurring refresh", refresh_user)

    return refresh


def job_name(job: Job) -> str:
    function = job.func if isinstance(job, partial) else job
    return str(getattr(function, "__qualname__", "job"))


def run_jobs(jobs: Sequence[Job]) -> None:
    """Run each job in turn. One failure does not stop the rest."""
    for job in jobs:
        try:
            job()
        except BusyError:
            logger.info("Scheduled %s skipped, because another job is running", job_name(job))
        except Exception:
            logger.exception("Scheduled %s failed", job_name(job))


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
