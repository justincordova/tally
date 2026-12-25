"""Category rules. Changes hold the sync lock, so a sync never saves results from old rules."""

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from tally.clock import today
from tally.db import DbSession
from tally.models import CategoryRule
from tally.models.enums import RuleField, RuleMatch
from tally.ownership import owner_of
from tally.recurring.service import refresh_recurring
from tally.routes.deps import AppSettings
from tally.schemas import Name
from tally.services import category_admin
from tally.services.categorize import load_rules
from tally.services.category_admin import RuleEdit
from tally.services.locks import sync_lock

router = APIRouter(prefix="/rules", tags=["rules"])


class RuleOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    position: int
    field: RuleField
    match: RuleMatch
    value: str
    category_id: int


class SavedRuleOut(RuleOut):
    changed: int = Field(description="How many transactions now show another category.")


class RulePattern(BaseModel):
    field: RuleField
    match: RuleMatch
    value: Name


class RuleCreate(RulePattern):
    category_id: int
    first: bool = Field(default=False, description="Put it ahead of every other rule.")


class RuleOrder(BaseModel):
    ids: list[int]


class RulePreview(BaseModel):
    matches: int


def saved_rule(rule: CategoryRule, changed: int) -> SavedRuleOut:
    return SavedRuleOut(**RuleOut.model_validate(rule).model_dump(), changed=changed)


@router.get("")
def list_rules(db: DbSession) -> list[RuleOut]:
    return [RuleOut.model_validate(rule) for rule in load_rules(db)]


@router.post("", status_code=201)
def create_rule(body: RuleCreate, db: DbSession, settings: AppSettings) -> SavedRuleOut:
    with sync_lock(owner_of(db), wait=True):
        before = category_admin.shown_categories(db)
        rule = category_admin.create_rule(
            db, body.field, body.match, body.value, body.category_id, first=body.first
        )
        changed = category_admin.count_changed(db, before)
        refresh_recurring(db, today(settings))
        db.commit()
    return saved_rule(rule, changed)


@router.post("/preview")
def preview_rule(body: RulePattern, db: DbSession) -> RulePreview:
    matches = category_admin.count_rule_matches(db, body.field, body.match, body.value)
    return RulePreview(matches=matches)


@router.put("/order")
def reorder_rules(body: RuleOrder, db: DbSession, settings: AppSettings) -> list[RuleOut]:
    """Set the order of all rules. The first match wins."""
    with sync_lock(owner_of(db), wait=True):
        rules = category_admin.reorder_rules(db, body.ids)
        refresh_recurring(db, today(settings))
        db.commit()
    return [RuleOut.model_validate(rule) for rule in rules]


@router.patch("/{rule_id}")
def update_rule(rule_id: int, body: RuleEdit, db: DbSession, settings: AppSettings) -> SavedRuleOut:
    with sync_lock(owner_of(db), wait=True):
        before = category_admin.shown_categories(db)
        rule = category_admin.update_rule(db, rule_id, body)
        changed = category_admin.count_changed(db, before)
        refresh_recurring(db, today(settings))
        db.commit()
    return saved_rule(rule, changed)


@router.delete("/{rule_id}", status_code=204)
def delete_rule(rule_id: int, db: DbSession, settings: AppSettings) -> None:
    with sync_lock(owner_of(db), wait=True):
        category_admin.delete_rule(db, rule_id)
        refresh_recurring(db, today(settings))
        db.commit()
