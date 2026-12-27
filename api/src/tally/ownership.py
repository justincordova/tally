"""Keep every account's data apart.

Each table that holds someone's data has a `user_id`. A session is tied to one user, and every
query it runs through the ORM only sees, changes, and deletes that user's rows. New rows get the
same owner. A session that is not tied to anyone can't touch these tables at all, so forgetting
to set the user is an error instead of a leak.

Inserts written as statements are not covered, and have to set `user_id` themselves.
"""

from typing import Any

from sqlalchemy import ForeignKey, or_
from sqlalchemy.event import listen
from sqlalchemy.orm import (
    Mapped,
    ORMExecuteState,
    Session,
    mapped_column,
    sessionmaker,
    with_loader_criteria,
)
from sqlalchemy.sql import visitors
from sqlalchemy.sql.schema import Table

# A query option for the few places that really need every user's rows.
ALL_USERS = {"all_users": True}
_USER = "user_id"
_SYSTEM = "system"


class Owned:
    """A row that belongs to one user."""

    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)


class MaybeOwned:
    """A row that belongs to one user, or to the whole installation if it has no owner."""

    user_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"), index=True)


def act_as(db: Session, user_id: int) -> None:
    """Tie a session to one user. Everything loaded for somebody else is dropped first."""
    if db.info.get(_USER) not in (None, user_id):
        db.expunge_all()
    db.info[_USER] = user_id


def act_as_system(db: Session) -> None:
    """Let a session see every user's rows. Only for work that is not done for one user."""
    db.info[_SYSTEM] = True


def owner_of(db: Session) -> int:
    user_id = db.info.get(_USER)
    if user_id is None:
        raise RuntimeError("This session is not tied to a user.")
    return int(user_id)


def _uses_owned_table(statement: Any) -> bool:
    return any(
        isinstance(element, Table) and _USER in element.c and element.name != "sessions"
        for element in visitors.iterate(statement)
    )


def _limit_to_owner(state: ORMExecuteState) -> None:
    if state.is_insert or state.execution_options.get("all_users"):
        return
    user_id = state.session.info.get(_USER)
    if user_id is None:
        if not state.session.info.get(_SYSTEM) and _uses_owned_table(state.statement):
            raise RuntimeError("This query reads private data, but its session has no user.")
        return
    if not state.is_orm_statement and _uses_owned_table(state.statement):
        raise RuntimeError("Query the model instead of its table, so that it can be limited.")
    state.statement = state.statement.options(
        with_loader_criteria(Owned, lambda cls: cls.user_id == user_id, include_aliases=True),
        with_loader_criteria(
            MaybeOwned,
            lambda cls: or_(cls.user_id == user_id, cls.user_id.is_(None)),
            include_aliases=True,
        ),
    )


def _set_owner(db: Session, *_: object) -> None:
    user_id = db.info.get(_USER)
    for row in db.new:
        if not isinstance(row, Owned | MaybeOwned):
            continue
        if row.user_id is None and user_id is not None:
            row.user_id = user_id
        elif user_id is not None and row.user_id != user_id:
            raise RuntimeError("This row belongs to another user.")


def keep_users_apart(factory: sessionmaker[Session]) -> None:
    listen(factory, "do_orm_execute", _limit_to_owner)
    listen(factory, "before_flush", _set_owner)
