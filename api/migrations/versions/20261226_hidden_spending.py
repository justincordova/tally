"""stop treating cash withdrawals, payment apps, wires, and deposits as transfers

Revision ID: f3b8a61c9d27
Revises: e19c5d70ab42
Create Date: 2026-12-26 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f3b8a61c9d27"
down_revision: str | Sequence[str] | None = "e19c5d70ab42"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Each broad category, and the detailed ones under it that really are transfers.
TRANSFERS = {
    "TRANSFER_IN": (
        "TRANSFER_IN_ACCOUNT_TRANSFER",
        "TRANSFER_IN_SAVINGS",
        "TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS",
        "TRANSFER_IN_CASH_ADVANCES_AND_LOANS",
    ),
    "TRANSFER_OUT": (
        "TRANSFER_OUT_ACCOUNT_TRANSFER",
        "TRANSFER_OUT_SAVINGS",
        "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS",
        "TRANSFER_OUT_CRYPTO",
    ),
}


def upgrade() -> None:
    op.add_column("transactions", sa.Column("counted_on", sa.Date(), nullable=True))
    for table, column in (
        ("transactions", "moved_balance"),
        ("transactions", "auto_reviewed"),
        ("recurring_series", "manual"),
        ("budgets", "restores"),
    ):
        op.add_column(
            table, sa.Column(column, sa.Boolean(), nullable=False, server_default=sa.false())
        )
        op.alter_column(table, column, server_default=None)

    for broad, details in TRANSFERS.items():
        for detailed in details:
            op.execute(
                "INSERT INTO plaid_category_map (user_id, plaid_category, category_id) "  # noqa: S608
                f"SELECT user_id, '{detailed}', category_id FROM plaid_category_map "
                f"WHERE plaid_category = '{broad}' ON CONFLICT DO NOTHING"
            )
        op.execute(f"DELETE FROM plaid_category_map WHERE plaid_category = '{broad}'")  # noqa: S608

    # Someone may already have a Cash category. Theirs is used if it is for spending.
    op.execute(
        'INSERT INTO categories (user_id, name, "group", icon, kind) '
        "SELECT id, 'Cash', 'Money', 'banknote', 'expense' FROM users ON CONFLICT DO NOTHING"
    )
    op.execute(
        "INSERT INTO plaid_category_map (user_id, plaid_category, category_id) "
        "SELECT user_id, 'TRANSFER_OUT_WITHDRAWAL', id FROM categories "
        "WHERE name = 'Cash' AND kind = 'expense' ON CONFLICT DO NOTHING"
    )

    # The same lookup the app does, for only the rows whose answer changed.
    op.execute(
        "UPDATE transactions SET plaid_category_id = (SELECT category_id FROM plaid_category_map "
        "WHERE user_id = transactions.user_id AND plaid_category = transactions.plaid_category) "
        "WHERE plaid_category LIKE 'TRANSFER\\_%'"
    )
    op.execute(
        "UPDATE transactions SET plaid_category_id = map.category_id "
        "FROM plaid_category_map AS map, accounts "
        "WHERE map.user_id = transactions.user_id "
        "AND map.plaid_category = 'LOAN_PAYMENTS_CREDIT_CARD_PAYMENT' "
        "AND accounts.id = transactions.account_id AND accounts.type = 'credit' "
        "AND transactions.plaid_category LIKE 'LOAN\\_PAYMENTS%'"
    )

    # These were transfers when they were reviewed, so finding their other half is a new question.
    op.execute(
        "UPDATE transactions SET auto_reviewed = true "
        "WHERE plaid_category LIKE 'TRANSFER\\_%' AND reviewed_at IS NOT NULL "
        "AND plaid_category_id IS NULL AND user_category_id IS NULL AND rule_category_id IS NULL"
    )

    # A bank keeps its row when its user deletes their account.
    op.alter_column("plaid_items", "user_id", existing_type=sa.Integer(), nullable=True)


def downgrade() -> None:
    op.execute("UPDATE plaid_items SET user_id = (SELECT min(id) FROM users) WHERE user_id IS NULL")
    op.alter_column("plaid_items", "user_id", existing_type=sa.Integer(), nullable=False)
    # Older versions don't know these, and the next refresh recalculates every series.
    op.execute("DELETE FROM recurring_series WHERE manual OR cadence = 'biweekly'")
    op.execute("UPDATE transactions SET source = 'csv' WHERE source = 'manual'")
    op.execute(
        "UPDATE transactions SET effective_date = coalesce(authorized_date, posted_date) "
        "WHERE counted_on IS NOT NULL"
    )
    op.drop_column("budgets", "restores")
    op.drop_column("recurring_series", "manual")
    op.drop_column("transactions", "auto_reviewed")
    op.drop_column("transactions", "moved_balance")
    op.drop_column("transactions", "counted_on")
    # The Cash category stays, because it can have budgets and rules by now.
    for broad, details in TRANSFERS.items():
        op.execute(
            "INSERT INTO plaid_category_map (user_id, plaid_category, category_id) "  # noqa: S608
            f"SELECT user_id, '{broad}', category_id FROM plaid_category_map "
            f"WHERE plaid_category = '{details[0]}' ON CONFLICT DO NOTHING"
        )
