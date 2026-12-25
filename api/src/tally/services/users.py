"""Run scheduled work for every account."""

import logging
from collections.abc import Callable

from sqlalchemy import select

from tally.db import system_session
from tally.errors import BusyError
from tally.models import User

logger = logging.getLogger(__name__)


def for_each_user(name: str, work: Callable[[int], None]) -> None:
    """Do `work` for each user ID in turn. A problem with one does not stop the others."""
    with system_session() as db:
        user_ids = db.scalars(select(User.id).order_by(User.id)).all()
    for user_id in user_ids:
        try:
            work(user_id)
        except BusyError:
            logger.info("%s for user %d skipped, because another job is running", name, user_id)
        except Exception:
            logger.exception("%s for user %d failed", name, user_id)
