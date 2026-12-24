from collections.abc import Iterator
from contextlib import contextmanager

from psycopg.errors import LockNotAvailable
from sqlalchemy import Connection, text
from sqlalchemy.exc import OperationalError

from tally.db import get_engine
from tally.errors import BusyError

_SYNC_LOCK_ID = 7_425_501
EDIT_WAIT_MS = 3000


def take_lock(connection: Connection, wait: bool) -> bool:
    if not wait:
        query = text("SELECT pg_try_advisory_xact_lock(:id)")
        return bool(connection.scalar(query, {"id": _SYNC_LOCK_ID}))
    connection.execute(
        text("SELECT set_config('lock_timeout', :limit, true)"), {"limit": f"{EDIT_WAIT_MS}ms"}
    )
    try:
        connection.execute(text("SELECT pg_advisory_xact_lock(:id)"), {"id": _SYNC_LOCK_ID})
    except OperationalError as error:
        if isinstance(error.orig, LockNotAvailable):
            return False
        raise
    return True


@contextmanager
def sync_lock(*, wait: bool = False) -> Iterator[None]:
    """Allow one sync, import, or recurring refresh at a time across the whole app.

    The lock belongs to a transaction on its own connection. Postgres releases it when that
    transaction ends, even if the work fails or the process dies. Quick edits `wait` a few seconds
    for a short job to finish. Everything else fails at once.
    """
    with get_engine().begin() as connection:
        if not take_lock(connection, wait):
            raise BusyError("A sync or import is already running. Try again in a moment.")
        yield
