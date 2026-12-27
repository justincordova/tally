"""Linking, finding, and removing banks."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

from cryptography.fernet import InvalidToken
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session, selectinload

from tally.clock import utc_now
from tally.config import AppMode, Settings
from tally.errors import ConflictError, NotFoundError, TallyError
from tally.models import Account, PlaidItem
from tally.models.enums import ItemStatus
from tally.ownership import ALL_USERS
from tally.plaid.client import PlaidClient, PlaidError
from tally.security import decrypt, encrypt, token_key

# Plaid's Trial plan allows this many Production Items in total, including removed ones.
ITEM_LIMIT = 10
ALREADY_REMOVED = frozenset({"ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"})


class LinkingDisabledError(TallyError):
    status_code = 403


@dataclass(frozen=True, slots=True)
class LinkAccount:
    """What Link reports about an account before its token is exchanged."""

    name: str
    mask: str | None


def check_linking_allowed(settings: Settings) -> None:
    if settings.app_mode is AppMode.PRODUCTION and not settings.allow_production_linking:
        raise LinkingDisabledError(
            "Linking real banks is turned off. Set ALLOW_PRODUCTION_LINKING=true to allow it."
        )


def read_access_token(item: PlaidItem, settings: Settings) -> str:
    try:
        return decrypt(item.encrypted_access_token, token_key(settings))
    except InvalidToken:
        raise ConflictError(
            "The saved bank connection cannot be read. Check TOKEN_ENCRYPTION_KEY."
        ) from None


def has_readable_token(item: PlaidItem, settings: Settings) -> bool:
    """False after TOKEN_ENCRYPTION_KEY was changed or lost."""
    if settings.token_encryption_key is None:
        return False
    try:
        read_access_token(item, settings)
    except ConflictError:
        return False
    return True


def find_item(db: Session, item_id: int) -> PlaidItem:
    item = db.get(PlaidItem, item_id)
    if item is None or item.removed_at is not None:
        raise NotFoundError("That bank is not linked.")
    return item


def list_items(db: Session) -> Sequence[PlaidItem]:
    return db.scalars(
        select(PlaidItem).where(PlaidItem.removed_at.is_(None)).order_by(PlaidItem.id)
    ).all()


def count_recorded_items(db: Session) -> int:
    """Every user's banks, because they all share one Plaid plan."""
    query = select(func.count()).select_from(PlaidItem)
    return db.scalar(query, execution_options=ALL_USERS) or 0


def same_account(known: Account, new: LinkAccount) -> bool:
    if known.mask and new.mask:
        return known.mask == new.mask
    return known.name.casefold() == new.name.casefold()


def is_likely_duplicate(
    db: Session,
    institution_id: str | None,
    institution_name: str,
    accounts: Sequence[LinkAccount],
) -> bool:
    """Compare a bank with those already linked.

    A removed bank still counts if its history was kept, because linking it again would record the
    same transactions twice. A bank with no accounts yet has not synced, so it cannot be ruled out.
    """
    same_bank = func.lower(PlaidItem.institution_name) == institution_name.lower()
    if institution_id is not None:
        same_bank = or_(same_bank, PlaidItem.institution_id == institution_id)
    items = db.scalars(
        select(PlaidItem).where(same_bank).options(selectinload(PlaidItem.accounts))
    ).all()
    for item in items:
        if item.removed_at is None and not item.accounts:
            return True
        known = [a for a in item.accounts if item.removed_at is None or not a.hidden]
        if any(same_account(account, new) for account in known for new in accounts):
            return True
    return False


def link_item(
    db: Session,
    client: PlaidClient,
    settings: Settings,
    public_token: str,
    institution_id: str | None,
    institution_name: str,
) -> PlaidItem:
    """Exchange a public token and save the bank.

    Commits right away: losing the access token would waste one of the few allowed Items.
    """
    key = token_key(settings)
    linked = client.exchange_public_token(public_token)
    item = db.scalar(select(PlaidItem).where(PlaidItem.provider_item_id == linked.item_id))
    if item is None:
        item = PlaidItem(
            provider_item_id=linked.item_id,
            institution_id=institution_id,
            institution_name=institution_name,
        )
        db.add(item)
    item.encrypted_access_token = encrypt(linked.access_token, key)
    db.commit()
    return item


def remove_item(
    db: Session,
    client: PlaidClient,
    settings: Settings,
    item: PlaidItem,
    today: date,
    keep_history: bool,
    only_here: bool = False,
) -> None:
    """Disconnect a bank and close its accounts. The caller holds the sync lock and commits.

    `only_here` gives up on telling Plaid if the token can't be read. The user then has to end
    the access at the bank.
    """
    try:
        if not only_here or has_readable_token(item, settings):
            client.remove_item(read_access_token(item, settings))
    except PlaidError as error:
        if error.code not in ALREADY_REMOVED:
            raise
    item.status = ItemStatus.REMOVED
    item.removed_at = utc_now()
    for account in item.accounts:
        account.closed_at = account.closed_at or today
        account.hidden = account.hidden or not keep_history
    db.flush()
