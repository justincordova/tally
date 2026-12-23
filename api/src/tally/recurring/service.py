from datetime import date

from sqlalchemy.orm import Session


def refresh_recurring(db: Session, today: date) -> None:
    """Recalculate all series from full history. The caller holds the sync lock and commits."""
    raise NotImplementedError
