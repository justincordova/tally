from datetime import date

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict

from tally.clock import month_start, today
from tally.db import DbSession
from tally.models.enums import CategoryKind
from tally.ownership import owner_of
from tally.recurring.service import refresh_recurring, refresh_unless_syncing
from tally.routes.deps import AppSettings
from tally.schemas import Name
from tally.services import category_admin
from tally.services.category_admin import CategoryEdit
from tally.services.locks import sync_lock

router = APIRouter(prefix="/categories", tags=["categories"])


class CategoryOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    group: str
    icon: str
    kind: CategoryKind
    rollover_from: date | None


class CategoryCreate(BaseModel):
    name: Name
    group: Name
    icon: Name = "tag"
    kind: CategoryKind
    rollover: bool = False


@router.get("")
def list_categories(db: DbSession) -> list[CategoryOut]:
    return [CategoryOut.model_validate(row) for row in category_admin.list_categories(db)]


@router.post("", status_code=201)
def create_category(body: CategoryCreate, db: DbSession, settings: AppSettings) -> CategoryOut:
    rollover_from = month_start(today(settings)) if body.rollover else None
    category = category_admin.create_category(
        db, body.name, body.group, body.icon, body.kind, rollover_from
    )
    db.commit()
    return CategoryOut.model_validate(category)


@router.patch("/{category_id}")
def update_category(
    category_id: int, body: CategoryEdit, db: DbSession, settings: AppSettings
) -> CategoryOut:
    category = category_admin.update_category(db, category_id, body, today(settings))
    db.commit()
    if "kind" in body.model_fields_set:
        refresh_unless_syncing(db, today(settings))
    return CategoryOut.model_validate(category)


@router.delete("/{category_id}", status_code=204)
def delete_category(
    category_id: int, db: DbSession, settings: AppSettings, replacement_id: int | None = None
) -> None:
    # A running sync may still be assigning this category to new transactions.
    with sync_lock(owner_of(db), wait=True):
        category_admin.delete_category(db, category_id, replacement_id)
        refresh_recurring(db, today(settings))
        db.commit()
