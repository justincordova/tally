import logging
from datetime import datetime
from typing import Annotated, Literal, Self

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from tally.clock import today
from tally.db import DbSession
from tally.models.enums import ItemStatus, RunKind, RunStatus
from tally.ownership import owner_of
from tally.plaid import items
from tally.plaid.client import PlaidClient, get_client
from tally.plaid.sync import sync_items
from tally.recurring.service import refresh_recurring
from tally.routes.deps import AppSettings
from tally.services import runs
from tally.services.locks import sync_lock

router = APIRouter(tags=["plaid"])
logger = logging.getLogger(__name__)

RECENT_RUNS = 50

Plaid = Annotated[PlaidClient, Depends(get_client)]


class LinkTokenRequest(BaseModel):
    item_id: int | None = None
    select_accounts: bool = Field(
        default=False,
        description="Let the user change which accounts the bank in `item_id` shares.",
    )

    @model_validator(mode="after")
    def require_item(self) -> Self:
        if self.select_accounts and self.item_id is None:
            raise ValueError("Choose a linked bank to change its accounts.")
        return self


class LinkTokenResponse(BaseModel):
    link_token: str


class LinkAccountIn(BaseModel):
    name: str = Field(max_length=200)
    mask: str | None = Field(default=None, max_length=20)


class LinkItemRequest(BaseModel):
    public_token: str = Field(min_length=1, max_length=500)
    institution_id: str | None = Field(default=None, max_length=100)
    institution_name: str = Field(min_length=1, max_length=200)
    accounts: list[LinkAccountIn] = Field(max_length=200)
    confirm_duplicate: bool = False


class DuplicateItemResponse(BaseModel):
    detail: str
    code: Literal["likely_duplicate"] = "likely_duplicate"


class PlaidItemResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    institution_name: str
    status: ItemStatus
    history_complete: bool
    last_synced_at: datetime | None
    created_at: datetime
    readable: bool = Field(
        default=True, description="False if TOKEN_ENCRYPTION_KEY no longer opens the connection."
    )


class PlaidItemList(BaseModel):
    items: list[PlaidItemResponse]
    recorded_count: int
    limit: int


class SyncRunResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    kind: RunKind
    plaid_item_id: int | None
    status: RunStatus
    started_at: datetime
    finished_at: datetime | None
    added: int
    modified: int
    removed: int
    error: str | None
    can_undo: bool = Field(
        default=False, description="True for a CSV import that still has transactions."
    )


@router.post("/plaid/link-token")
def create_link_token(
    body: LinkTokenRequest, db: DbSession, settings: AppSettings, client: Plaid
) -> LinkTokenResponse:
    """Start Link for a new bank, or to repair or change the bank in `item_id`."""
    if body.item_id is None:
        items.check_linking_allowed(settings)
        return LinkTokenResponse(link_token=client.create_link_token(owner_of(db)))
    access_token = items.read_access_token(items.find_item(db, body.item_id), settings)
    return LinkTokenResponse(
        link_token=client.create_link_token(owner_of(db), access_token, body.select_accounts)
    )


@router.post(
    "/plaid/items",
    status_code=201,
    response_model=PlaidItemResponse,
    responses={409: {"model": DuplicateItemResponse}},
)
def link_item(
    body: LinkItemRequest, db: DbSession, settings: AppSettings, client: Plaid
) -> PlaidItemResponse | JSONResponse:
    items.check_linking_allowed(settings)
    accounts = [items.LinkAccount(account.name, account.mask) for account in body.accounts]
    if not body.confirm_duplicate and items.is_likely_duplicate(
        db, body.institution_id, body.institution_name, accounts
    ):
        duplicate = DuplicateItemResponse(
            detail=f"{body.institution_name} looks like a bank you already linked. "
            "Linking it twice can break the first connection."
        )
        return JSONResponse(duplicate.model_dump(), status_code=409)
    item = items.link_item(
        db, client, settings, body.public_token, body.institution_id, body.institution_name
    )
    logger.info("Bank %d linked", item.id)
    return PlaidItemResponse.model_validate(item)


@router.get("/plaid/items")
def list_items(db: DbSession, settings: AppSettings) -> PlaidItemList:
    """List linked banks. The count includes removed ones, which still use a Trial slot."""
    return PlaidItemList(
        items=[
            PlaidItemResponse.model_validate(item).model_copy(
                update={"readable": settings.is_demo or items.has_readable_token(item, settings)}
            )
            for item in items.list_items(db)
        ],
        recorded_count=items.count_recorded_items(db),
        limit=items.ITEM_LIMIT,
    )


@router.post("/plaid/items/{item_id}/repaired")
def mark_repaired(item_id: int, db: DbSession) -> PlaidItemResponse:
    """Resume syncing after Link's update mode succeeds."""
    item = items.find_item(db, item_id)
    item.status = ItemStatus.ACTIVE
    db.commit()
    logger.info("Bank %d repaired", item_id)
    return PlaidItemResponse.model_validate(item)


@router.delete("/plaid/items/{item_id}", status_code=204)
def remove_item(
    item_id: int,
    keep_history: bool,
    db: DbSession,
    settings: AppSettings,
    client: Plaid,
    only_here: bool = False,
) -> None:
    """Disconnect a bank. `only_here` also works when its saved connection can't be read."""
    with sync_lock(owner_of(db), wait=True):
        item = items.find_item(db, item_id)
        items.remove_item(db, client, settings, item, today(settings), keep_history, only_here)
        refresh_recurring(db, today(settings))
        db.commit()
    logger.info("Bank %d removed, history %s", item_id, "kept" if keep_history else "hidden")


@router.post("/sync")
def sync_now(db: DbSession, settings: AppSettings, client: Plaid) -> list[SyncRunResponse]:
    """Sync every linked bank. A bank that fails is reported in its run, not as an HTTP error."""
    user_id = owner_of(db)
    # Banks can take a while, so do not keep a transaction open behind them.
    db.close()
    return [SyncRunResponse.model_validate(run) for run in sync_items(client, settings, user_id)]


@router.get("/sync/runs")
def list_runs(db: DbSession, kind: RunKind | None = None) -> list[SyncRunResponse]:
    """The latest runs of one kind, newest first. Without a kind, all but backups."""
    recent = runs.recent_runs(db, RECENT_RUNS, kind)
    undoable = runs.undoable_run_ids(db, [run.id for run in recent])
    return [
        SyncRunResponse.model_validate(run).model_copy(update={"can_undo": run.id in undoable})
        for run in recent
    ]
