from datetime import date
from decimal import Decimal
from typing import Any

from sqlalchemy.orm import Session

from tally.models import Account, Transaction
from tally.models.enums import AccountType, TransactionSource


def make_account(db: Session, **values: Any) -> Account:
    account = Account(**{"name": "Checking", "type": AccountType.DEPOSITORY, **values})
    db.add(account)
    db.flush()
    return account


def make_transaction(
    db: Session, account: Account, amount: str, day: date = date(2026, 12, 1), **values: Any
) -> Transaction:
    defaults: dict[str, Any] = {
        "source": TransactionSource.DEMO,
        "posted_date": day,
        "effective_date": day,
        "description": "Test purchase",
    }
    transaction = Transaction(
        account_id=account.id, amount=Decimal(amount), **{**defaults, **values}
    )
    db.add(transaction)
    db.flush()
    return transaction
