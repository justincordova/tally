"""First-run data. Runs before the api starts, and later runs change nothing."""

import logging

from sqlalchemy.orm import Session

from tally.clock import today
from tally.config import Settings
from tally.demo.generate import generate_demo
from tally.models import User
from tally.recurring.service import refresh_recurring
from tally.services.auth import save_user
from tally.services.default_categories import seed_categories

# Shown in the README. Only demo mode ever creates this user.
DEMO_EMAIL = "demo@tally.local"
DEMO_PASSWORD = "tally-demo"  # noqa: S105

logger = logging.getLogger(__name__)


def prepare(db: Session, settings: Settings) -> None:
    """Load the demo in demo mode, or the default categories otherwise. The caller commits."""
    if not settings.is_demo:
        seed_categories(db)
        logger.info("The default categories are in place")
        return
    if db.get(User, 1) is not None:
        logger.info("The demo data is already loaded")
        return
    now = today(settings)
    generate_demo(db, now)
    refresh_recurring(db, now)
    save_user(db, DEMO_EMAIL, DEMO_PASSWORD).name = "Demo"
    logger.info("Loaded the demo data")
