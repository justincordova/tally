from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import text

from tally.db import get_engine

BEFORE_PROVIDERS = "8d24b6c1e05f"


@pytest.fixture
def config(db: object) -> Iterator[Config]:
    config = Config(Path(__file__).parents[1] / "alembic.ini")
    yield config
    command.upgrade(config, "head")


def test_a_saved_anthropic_key_survives_the_move_to_providers(config: Config) -> None:
    command.downgrade(config, BEFORE_PROVIDERS)
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO assistant_settings (id, encrypted_api_key, model) "
                "VALUES (1, 'sealed', 'claude-opus-5-6')"
            )
        )
    command.upgrade(config, "head")
    with get_engine().connect() as connection:
        accounts = connection.execute(text("SELECT * FROM assistant_accounts")).all()
        provider = connection.scalar(text("SELECT provider FROM assistant_settings"))
    assert [tuple(row) for row in accounts] == [("anthropic", "sealed", None, "claude-opus-5-6")]
    assert provider == "anthropic"

    command.downgrade(config, BEFORE_PROVIDERS)
    with get_engine().connect() as connection:
        saved = connection.execute(text("SELECT encrypted_api_key, model FROM assistant_settings"))
        assert tuple(saved.one()) == ("sealed", "claude-opus-5-6")


def test_older_versions_drop_the_cadences_they_do_not_know(config: Config) -> None:
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO recurring_series (merchant_key, merchant, cadence, expected_amount, "
                "last_date, next_date, confidence, status, dismissed) "
                "SELECT cadence, 'Gym', cadence, -1, now(), now(), 1, 'active', false "
                "FROM unnest(ARRAY['monthly', 'half_yearly']) AS cadence"
            )
        )
    command.downgrade(config, "b5e07d3f9a14")
    with get_engine().connect() as connection:
        left = connection.scalars(text("SELECT cadence FROM recurring_series")).all()
    assert left == ["monthly"]
