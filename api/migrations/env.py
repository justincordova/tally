from alembic import context

from tally.config import get_settings
from tally.db import get_engine
from tally.log import setup_logging
from tally.models import Base

if context.is_offline_mode():
    raise SystemExit("Offline migrations are not supported.")

setup_logging(get_settings().log_level)

with get_engine().connect() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()
