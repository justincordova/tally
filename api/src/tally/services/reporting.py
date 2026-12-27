"""The one definition of what counts. Budgets, cash flow, and the dashboard all build on it."""

from sqlalchemy import ColumnElement, Select, Subquery, case, func, literal, select

from tally.models import Account, Category, Transaction, TransactionSplit
from tally.models.enums import AccountType, CategoryKind


def displayed_category_id() -> ColumnElement[int | None]:
    """Manual edit, then rule, then Plaid. Rows on loan accounts have no category of their own."""
    return case(
        (Account.type == AccountType.LOAN, None),
        else_=func.coalesce(
            Transaction.user_category_id,
            Transaction.rule_category_id,
            Transaction.plaid_category_id,
        ),
    )


def visible() -> Select[Transaction]:
    """Transactions the user can see: not removed and not on a hidden account."""
    return (
        select(Transaction)
        .join(Account, Transaction.account_id == Account.id)
        .where(Transaction.removed_at.is_(None), Account.hidden.is_(False))
    )


def reporting_lines() -> Subquery:
    """One row per transaction, or one per split, with the total each row belongs to.

    `kind` is always set. Loan-account rows are transfers, and uncategorized rows count as
    spending or income depending on direction. Uncategorized money into a card is a transfer,
    because it is nearly always a payment, and that is not income.
    """
    category_id = case(
        (Account.type == AccountType.LOAN, None),
        (TransactionSplit.id.is_not(None), TransactionSplit.category_id),
        else_=displayed_category_id(),
    )
    amount = func.coalesce(TransactionSplit.amount, Transaction.amount)
    lines = (
        select(
            Transaction.id.label("transaction_id"),
            Transaction.account_id,
            Transaction.effective_date.label("date"),
            Transaction.recurring_series_id,
            category_id.label("category_id"),
            amount.label("amount"),
            (Account.type == AccountType.LOAN).label("on_loan"),
            (Account.type == AccountType.CREDIT).label("on_card"),
        )
        .join(Account, Transaction.account_id == Account.id)
        .outerjoin(TransactionSplit, TransactionSplit.transaction_id == Transaction.id)
        .where(
            Transaction.removed_at.is_(None),
            Transaction.excluded.is_(False),
            Account.hidden.is_(False),
            Account.currency == "USD",
        )
        .subquery("raw_lines")
    )
    kind = case(
        (lines.c.on_loan, literal(CategoryKind.TRANSFER.value)),
        (Category.kind.is_not(None), Category.kind),
        (lines.c.amount < 0, literal(CategoryKind.EXPENSE.value)),
        (lines.c.on_card, literal(CategoryKind.TRANSFER.value)),
        else_=literal(CategoryKind.INCOME.value),
    )
    return (
        select(lines, kind.label("kind"))
        .outerjoin(Category, Category.id == lines.c.category_id)
        .subquery("lines")
    )
