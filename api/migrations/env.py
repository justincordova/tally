from alembic import context

from tally.db import get_engine
from tally.models import Base

if context.is_offline_mode():
    raise SystemExit("Offline migrations are not supported.")

with get_engine().connect() as connection:
    context.configure(connection=connection, target_metadata=Base.metadata)
    with context.begin_transaction():
        context.run_migrations()
