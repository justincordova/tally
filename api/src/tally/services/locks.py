from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import text

from tally.db import get_engine
from tally.errors import ConflictError

_SYNC_LOCK_ID = 7_425_501


@contextmanager
def sync_lock() -> Iterator[None]:
    """Allow one sync, import, or recurring refresh at a time across the whole app.

    The lock belongs to a transaction on its own connection. Postgres releases it when that
    transaction ends, even if the work fails or the process dies.
    """
    with get_engine().begin() as connection:
        locked = connection.scalar(
            text("SELECT pg_try_advisory_xact_lock(:id)"), {"id": _SYNC_LOCK_ID}
        )
        if not locked:
            raise ConflictError("A sync or import is already running. Try again in a moment.")
        yield
