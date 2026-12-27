"""Work that covers whole accounts: running a job for each one, and deleting one."""

import logging
from collections.abc import Callable

from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from tally.clock import today
from tally.config import Settings
from tally.db import system_session
from tally.errors import BusyError, TallyError
from tally.models import Base, PlaidItem, User
from tally.ownership import MaybeOwned, Owned
from tally.plaid.client import PlaidClient
from tally.plaid.items import list_items, remove_item
from tally.recurring.service import detect_unless_unchanged, refresh_missed
from tally.services.locks import sync_lock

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


def owned_models() -> list[type[Owned | MaybeOwned]]:
    """Every table with private data, ordered so that rows go before the ones they point to."""
    models = {mapper.local_table: mapper.class_ for mapper in Base.registry.mappers}
    ordered = [models[table] for table in reversed(Base.metadata.sorted_tables)]
    return [model for model in ordered if issubclass(model, Owned | MaybeOwned)]


def delete_user(
    db: Session, user_id: int, settings: Settings, connect: Callable[[], PlaidClient]
) -> None:
    """Delete an account and everything in it. `db` must act as that user. Commits.

    Banks are disconnected first, one at a time. If one fails, the rest of the account is kept, so
    that nobody is left with a bank connection they can no longer see.
    """
    if settings.is_demo:
        raise TallyError("The demo account can't be deleted.")
    with sync_lock(user_id, wait=True):
        for item in list_items(db):
            remove_item(db, connect(), settings, item, today(settings), keep_history=False)
            db.commit()
        for model in owned_models():
            if model is not PlaidItem:
                db.execute(delete(model).where(model.user_id == user_id))
        # The row stays because it used one of the places in the Plaid plan, but says nothing.
        db.execute(
            update(PlaidItem)
            .where(PlaidItem.user_id == user_id)
            .values(
                user_id=None,
                encrypted_access_token="",
                institution_id=None,
                institution_name="",
                cursor=None,
            )
        )
        db.execute(delete(User).where(User.id == user_id))
        db.commit()
    refresh_missed.discard(user_id)
    detect_unless_unchanged.cache_clear()
    logger.info("Account %d deleted", user_id)
