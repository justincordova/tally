"""add the assistant's settings

Revision ID: 8d24b6c1e05f
Revises: 3c1f0a7d92be
Create Date: 2026-12-23 22:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "8d24b6c1e05f"
down_revision: str | Sequence[str] | None = "3c1f0a7d92be"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

AREAS = ("transactions", "budgets", "accounts", "bills")


def upgrade() -> None:
    op.create_table(
        "assistant_settings",
        sa.Column("id", sa.Integer(), autoincrement=False, nullable=False),
        sa.Column("encrypted_api_key", sa.String(), nullable=True),
        sa.Column("model", sa.String(length=40), nullable=False),
        *(
            sa.Column(f"can_read_{area}", sa.Boolean(), server_default=sa.true(), nullable=False)
            for area in AREAS
        ),
        sa.CheckConstraint("id = 1", name=op.f("ck_assistant_settings_single_row")),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_assistant_settings")),
    )


def downgrade() -> None:
    op.drop_table("assistant_settings")
