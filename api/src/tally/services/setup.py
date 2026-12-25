"""First-run data. Runs before the api starts, and later runs change nothing."""

import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.clock import today
from tally.config import Settings
from tally.demo.generate import generate_demo
from tally.models import User
from tally.recurring.service import refresh_recurring
from tally.services.auth import create_user

# Shown in the README. Only demo mode ever creates this user.
DEMO_EMAIL = "demo@tally.local"
DEMO_PASSWORD = "tally-demo"  # noqa: S105

logger = logging.getLogger(__name__)


def prepare(db: Session, settings: Settings) -> None:
    """Load the demo in demo mode. The caller commits."""
    if not settings.is_demo:
        return
    if db.scalar(select(User.id).limit(1)) is not None:
        logger.info("The demo data is already loaded")
        return
    now = today(settings)
    user = create_user(db, DEMO_EMAIL, DEMO_PASSWORD)
    user.name = "Demo"
    generate_demo(db, now)
    refresh_recurring(db, now)
    logger.info("Loaded the demo data")
