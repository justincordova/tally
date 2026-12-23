"""add the user's display name

Revision ID: 3c1f0a7d92be
Revises: eb6e57a4ae21
Create Date: 2026-12-23 20:10:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "3c1f0a7d92be"
down_revision: str | Sequence[str] | None = "eb6e57a4ae21"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("name", sa.String(), server_default="", nullable=False))


def downgrade() -> None:
    op.drop_column("users", "name")
