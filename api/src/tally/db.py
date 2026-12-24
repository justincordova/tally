from collections.abc import Iterator
from functools import lru_cache
from typing import Annotated

from fastapi import Depends
from sqlalchemy import Engine, create_engine
from sqlalchemy.exc import InterfaceError, OperationalError, SQLAlchemyError, TimeoutError
from sqlalchemy.orm import Session, sessionmaker

from tally.config import get_settings

CONNECT_TIMEOUT_SECONDS = 5


@lru_cache
def get_engine() -> Engine:
    url = get_settings().database_url.get_secret_value()
    # Errors would otherwise quote query values, which can be private, in the logs.
    return create_engine(
        url,
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={
            "connect_timeout": CONNECT_TIMEOUT_SECONDS,
            # Compiling a query takes longer than running it at this size.
            "options": "-c jit=off",
        },
    )


@lru_cache
def get_session_factory() -> sessionmaker[Session]:
    return sessionmaker(get_engine(), expire_on_commit=False)


def is_unavailable(error: SQLAlchemyError) -> bool:
    """Whether Postgres could not be reached, went away, or had no connection free."""
    if isinstance(error, TimeoutError):
        return True
    if not isinstance(error, OperationalError | InterfaceError):
        return False
    # A connection that was never made has no code. 08 is a lost one, and 57P a server shutdown.
    code = getattr(error.orig, "sqlstate", None)
    return error.connection_invalidated or code is None or code.startswith(("08", "57P"))


def get_db() -> Iterator[Session]:
    """Give each request its own session. Code after `yield` runs once the request finishes."""
    with get_session_factory()() as session:
        yield session


DbSession = Annotated[Session, Depends(get_db)]
