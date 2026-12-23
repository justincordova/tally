from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey
from sqlalchemy.orm import Mapped, mapped_column, relationship

from tally.models.base import Base, CreatedAt, PrimaryKey


class User(Base):
    __tablename__ = "users"
    # Tally has exactly one user, so the database allows only the row with id 1.
    __table_args__ = (CheckConstraint("id = 1", name="single_user"),)

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=False, default=1)
    email: Mapped[str] = mapped_column(unique=True)
    password_hash: Mapped[str]
    name: Mapped[str] = mapped_column(server_default="")
    created_at: Mapped[CreatedAt]


class UserSession(Base):
    __tablename__ = "sessions"

    id: Mapped[PrimaryKey]
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(unique=True)
    csrf_token: Mapped[str]
    expires_at: Mapped[datetime] = mapped_column(index=True)
    created_at: Mapped[CreatedAt]

    user: Mapped[User] = relationship()
