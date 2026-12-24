"""let the assistant use other providers

Revision ID: b5e07d3f9a14
Revises: 8d24b6c1e05f
Create Date: 2026-12-23 23:30:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b5e07d3f9a14"
down_revision: str | Sequence[str] | None = "8d24b6c1e05f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "assistant_accounts",
        sa.Column("provider", sa.String(length=20), nullable=False),
        sa.Column("encrypted_api_key", sa.String(), nullable=True),
        sa.Column("base_url", sa.String(), nullable=True),
        sa.Column("model", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("provider", name=op.f("pk_assistant_accounts")),
    )
    op.execute(
        "INSERT INTO assistant_accounts (provider, encrypted_api_key, model) "
        "SELECT 'anthropic', encrypted_api_key, model FROM assistant_settings"
    )
    op.add_column(
        "assistant_settings",
        sa.Column("provider", sa.String(length=20), server_default="anthropic", nullable=False),
    )
    op.alter_column("assistant_settings", "provider", server_default=None)
    op.drop_column("assistant_settings", "encrypted_api_key")
    op.drop_column("assistant_settings", "model")


def downgrade() -> None:
    op.add_column("assistant_settings", sa.Column("encrypted_api_key", sa.String(), nullable=True))
    op.add_column(
        "assistant_settings",
        sa.Column(
            "model", sa.String(length=40), server_default="claude-sonnet-5-6", nullable=False
        ),
    )
    op.alter_column("assistant_settings", "model", server_default=None)
    op.execute(
        "UPDATE assistant_settings SET encrypted_api_key = a.encrypted_api_key, "
        "model = COALESCE(a.model, assistant_settings.model) "
        "FROM assistant_accounts a WHERE a.provider = 'anthropic'"
    )
    op.drop_column("assistant_settings", "provider")
    op.drop_table("assistant_accounts")
