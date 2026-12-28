from collections.abc import Sequence
from datetime import date
from decimal import Decimal

from pydantic import Field
from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, joinedload

from tally.clock import local_date, month_start, utc_now
from tally.config import get_settings
from tally.errors import NotFoundError, TallyError
from tally.models import Account, BalanceSnapshot, Transaction
from tally.models.enums import AccountType
from tally.ownership import owner_of
from tally.schemas import Currency, Money, Name, PatchModel


class AccountEdit(PatchModel):
    """A bank sets everything but the name and `hidden` on its own accounts."""

    name: Name | None = None
    hidden: bool | None = None
    current_balance: Money | None = None
    type: AccountType | None = None
    currency: Currency | None = None
    closed: bool | None = Field(
        default=None, description="A closed account leaves net worth from today on."
    )


def list_accounts(db: Session) -> Sequence[Account]:
    """All accounts, open ones first."""
    return db.scalars(
        select(Account)
        .options(joinedload(Account.item))
        .order_by(Account.closed_at.is_not(None), Account.name, Account.id)
    ).all()


def record_balance(db: Session, account: Account, balance: Decimal, today: date) -> None:
    """Set the current balance and save today's snapshot. The last balance of the day wins."""
    account.current_balance = balance
    db.flush()
    db.execute(
        insert(BalanceSnapshot)
        .values(user_id=owner_of(db), account_id=account.id, date=today, balance=balance)
        .on_conflict_do_update(index_elements=["account_id", "date"], set_={"balance": balance})
    )


def review_history(transaction: Transaction, account: Account) -> None:
    """Mark a new transaction reviewed if it is older than the month its account was added.

    Otherwise a new bank would put years of history in the inbox.
    """
    added_on = local_date(account.created_at, get_settings())
    if transaction.effective_date < month_start(added_on):
        transaction.reviewed_at = utc_now()
        transaction.auto_reviewed = True


def create_csv_account(
    db: Session, name: str, account_type: AccountType, currency: str, balance: Decimal, today: date
) -> Account:
    account = Account(name=name, type=account_type, currency=currency)
    db.add(account)
    record_balance(db, account, balance, today)
    return account


def update_account(db: Session, account_id: int, edit: AccountEdit, today: date) -> Account:
    account = db.get(Account, account_id)
    if account is None:
        raise NotFoundError("That account no longer exists.")
    if account.plaid_item_id is not None:
        if edit.current_balance is not None:
            raise TallyError("Your bank sets this balance. You can only edit CSV accounts.")
        if edit.model_fields_set & {"type", "currency", "closed"}:
            raise TallyError(
                "Your bank sets this account's type and currency, and whether it's closed. "
                "You can only change them on CSV accounts."
            )
    if edit.current_balance is not None:
        if edit.current_balance != account.current_balance:
            # The new balance is right as it is, so deleting older entries must not move it.
            db.execute(
                update(Transaction)
                .where(Transaction.account_id == account_id, Transaction.moved_balance)
                .values(moved_balance=False)
            )
        record_balance(db, account, edit.current_balance, today)
    if edit.name is not None:
        account.name = edit.name
    if edit.hidden is not None:
        account.hidden = edit.hidden
    if edit.type is not None:
        account.type = edit.type
    if edit.currency is not None:
        account.currency = edit.currency
    if edit.closed is not None:
        account.closed_at = (account.closed_at or today) if edit.closed else None
    db.flush()
    return account
