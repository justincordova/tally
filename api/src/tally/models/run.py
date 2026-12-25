from datetime import datetime

from sqlalchemy import ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column

from tally.models.base import Base, CreatedAt, PrimaryKey
from tally.models.enums import RunKind, RunStatus
from tally.ownership import MaybeOwned


class SyncRun(MaybeOwned, Base):
    """A sync, an import, or a backup. Backups cover everyone, so they have no owner."""

    __tablename__ = "sync_runs"
    __table_args__ = (Index("ix_sync_runs_kind_started_at", "kind", "started_at"),)

    id: Mapped[PrimaryKey]
    kind: Mapped[RunKind] = mapped_column(String(10))
    plaid_item_id: Mapped[int | None] = mapped_column(ForeignKey("plaid_items.id"), index=True)
    status: Mapped[RunStatus] = mapped_column(String(10), default=RunStatus.RUNNING)
    started_at: Mapped[CreatedAt]
    finished_at: Mapped[datetime | None]
    added: Mapped[int] = mapped_column(default=0)
    modified: Mapped[int] = mapped_column(default=0)
    removed: Mapped[int] = mapped_column(default=0)
    error: Mapped[str | None]
