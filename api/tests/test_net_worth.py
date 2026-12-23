from datetime import date
from decimal import Decimal

from factories import make_account
from sqlalchemy.orm import Session

from tally.models import Account, BalanceSnapshot
from tally.models.enums import AccountType
from tally.services.net_worth import net_worth_history


def snapshot(db: Session, account: Account, day: int, balance: str) -> None:
    db.add(
        BalanceSnapshot(account_id=account.id, date=date(2026, 12, day), balance=Decimal(balance))
    )
    db.flush()


def history(db: Session, start: int, end: int) -> dict[int, Decimal]:
    points = net_worth_history(db, date(2026, 12, start), date(2026, 12, end))
    return {point.date.day: point.amount for point in points}


def test_assets_minus_liabilities_without_a_dip_on_missed_days(db: Session) -> None:
    checking = make_account(db)
    card = make_account(db, name="Card", type=AccountType.CREDIT)
    loan = make_account(db, name="Loan", type=AccountType.LOAN)
    for account, balance in ((checking, "1000"), (card, "200"), (loan, "500")):
        snapshot(db, account, 1, balance)
    snapshot(db, checking, 3, "1100")
    assert history(db, 1, 3) == {1: Decimal(300), 2: Decimal(300), 3: Decimal(400)}


def test_closed_account_leaves_from_its_closing_day(db: Session) -> None:
    snapshot(db, make_account(db), 1, "100")
    snapshot(db, make_account(db, closed_at=date(2026, 12, 3)), 1, "50")
    assert history(db, 1, 4) == {1: 150, 2: 150, 3: 100, 4: 100}


def test_hidden_and_foreign_accounts_do_not_count(db: Session) -> None:
    snapshot(db, make_account(db, hidden=True), 1, "100")
    snapshot(db, make_account(db, currency="EUR"), 1, "100")
    assert history(db, 1, 4) == {}


def test_range_uses_older_snapshots_and_starts_with_the_first(db: Session) -> None:
    account = make_account(db)
    snapshot(db, account, 5, "100")
    assert history(db, 1, 6) == {5: 100, 6: 100}
    assert history(db, 8, 9) == {8: 100, 9: 100}
