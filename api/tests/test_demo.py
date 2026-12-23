from datetime import date
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tally.clock import DEMO_TODAY
from tally.demo.generate import generate_demo
from tally.models import Account, BalanceSnapshot, Transaction
from tally.models.enums import AccountType
from tally.services.categorize import recategorize_all
from tally.services.reporting import reporting_lines


def fingerprint(db: Session) -> list[tuple[date, Decimal, str]]:
    rows = db.scalars(select(Transaction).order_by(Transaction.id))
    return [(row.effective_date, row.amount, row.description) for row in rows]


def test_demo_data_is_repeatable_and_never_in_the_future(db: Session) -> None:
    generate_demo(db)
    first = fingerprint(db)
    db.rollback()
    generate_demo(db)
    assert fingerprint(db) == first
    assert max(day for day, _, _ in first) == DEMO_TODAY


def test_demo_months_are_believable(db: Session) -> None:
    generate_demo(db)
    lines = reporting_lines()
    month = func.date_trunc("month", lines.c.date)
    rows = db.execute(
        select(month, func.sum(lines.c.amount))
        .where(lines.c.kind == "expense")
        .group_by(month)
        .order_by(month)
    ).all()
    assert len(rows) == 14
    assert all(Decimal(-5000) < total < Decimal(-1500) for _, total in rows)


def test_demo_balances_follow_transactions_and_stay_plausible(db: Session) -> None:
    generate_demo(db)
    for account in db.scalars(select(Account)):
        lowest = db.scalar(
            select(func.min(BalanceSnapshot.balance)).where(
                BalanceSnapshot.account_id == account.id
            )
        )
        assert lowest is not None
        assert lowest >= 0, f"{account.name} ({AccountType(account.type)}) dips to {lowest}"


def test_demo_categories_survive_a_rule_change(db: Session) -> None:
    generate_demo(db)
    rows = db.scalars(select(Transaction).order_by(Transaction.id)).all()
    before = [(row.plaid_category_id, row.rule_category_id) for row in rows]
    recategorize_all(db)
    assert [(row.plaid_category_id, row.rule_category_id) for row in rows] == before
    assert sum(category is None for category, _ in before) < 20
