from datetime import date
from typing import Annotated

from fastapi import APIRouter
from pydantic import BaseModel, Field, StringConstraints

from tally.clock import today
from tally.db import DbSession
from tally.models import Account
from tally.models.enums import LIABILITY_TYPES, AccountType
from tally.recurring.service import refresh_unless_syncing
from tally.routes.deps import AppSettings
from tally.schemas import Money, Name
from tally.services import accounts
from tally.services.accounts import AccountEdit

router = APIRouter(prefix="/accounts", tags=["accounts"])

Currency = Annotated[str, StringConstraints(pattern=r"^[A-Z]{3}$")]


class AccountOut(BaseModel):
    id: int
    plaid_item_id: int | None = Field(description="Null for CSV accounts.")
    institution_name: str | None
    name: str
    mask: str | None
    type: AccountType
    subtype: str | None
    currency: str
    current_balance: Money | None = Field(description="The amount owed if this is a liability.")
    is_liability: bool
    hidden: bool
    closed_at: date | None


class AccountCreate(BaseModel):
    name: Name
    type: AccountType
    currency: Currency = "USD"
    current_balance: Money


def to_out(account: Account) -> AccountOut:
    return AccountOut(
        id=account.id,
        plaid_item_id=account.plaid_item_id,
        institution_name=account.item.institution_name if account.item else None,
        name=account.name,
        mask=account.mask,
        type=account.type,
        subtype=account.subtype,
        currency=account.currency,
        current_balance=account.current_balance,
        is_liability=account.type in LIABILITY_TYPES,
        hidden=account.hidden,
        closed_at=account.closed_at,
    )


@router.get("")
def list_accounts(db: DbSession) -> list[AccountOut]:
    return [to_out(account) for account in accounts.list_accounts(db)]


@router.post("", status_code=201)
def create_account(body: AccountCreate, db: DbSession, settings: AppSettings) -> AccountOut:
    account = accounts.create_csv_account(
        db, body.name, body.type, body.currency, body.current_balance, today(settings)
    )
    db.commit()
    return to_out(account)


@router.patch("/{account_id}")
def update_account(
    account_id: int, body: AccountEdit, db: DbSession, settings: AppSettings
) -> AccountOut:
    account = accounts.update_account(db, account_id, body, today(settings))
    db.commit()
    if "hidden" in body.model_fields_set:
        refresh_unless_syncing(db, today(settings))
    return to_out(account)
