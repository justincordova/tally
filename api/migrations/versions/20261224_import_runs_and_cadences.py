"""link imported transactions to their import, and make room for longer cadences

Revision ID: c7a92e4b6d18
Revises: b5e07d3f9a14
Create Date: 2026-12-24 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c7a92e4b6d18"
down_revision: str | Sequence[str] | None = "b5e07d3f9a14"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("transactions", sa.Column("import_run_id", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_transactions_import_run_id_sync_runs"),
        "transactions",
        "sync_runs",
        ["import_run_id"],
        ["id"],
    )
    op.create_index(
        op.f("ix_transactions_import_run_id"), "transactions", ["import_run_id"], unique=False
    )
    op.alter_column(
        "recurring_series",
        "cadence",
        existing_type=sa.String(length=10),
        type_=sa.String(length=20),
        existing_nullable=False,
    )


def downgrade() -> None:
    # Older versions don't know these cadences, and the next refresh recalculates every series.
    op.execute("DELETE FROM recurring_series WHERE cadence IN ('quarterly', 'half_yearly')")
    op.alter_column(
        "recurring_series",
        "cadence",
        existing_type=sa.String(length=20),
        type_=sa.String(length=10),
        existing_nullable=False,
    )
    op.drop_index(op.f("ix_transactions_import_run_id"), table_name="transactions")
    op.drop_constraint(
        op.f("fk_transactions_import_run_id_sync_runs"), "transactions", type_="foreignkey"
    )
    op.drop_column("transactions", "import_run_id")
