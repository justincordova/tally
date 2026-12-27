from collections.abc import Iterator
from pathlib import Path

import pytest
from alembic import command
from alembic.config import Config
from factories import make_account, make_transaction
from sqlalchemy import text
from sqlalchemy.orm import Session

from tally.db import get_engine, system_session
from tally.models.enums import AccountType
from tally.services.auth import create_user
from tally.services.default_categories import seed_categories

BEFORE_PROVIDERS = "8d24b6c1e05f"
BEFORE_ACCOUNTS = "c7a92e4b6d18"
BEFORE_HIDDEN_SPENDING = "e19c5d70ab42"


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
        accounts = connection.execute(
            text("SELECT provider, encrypted_api_key, base_url, model FROM assistant_accounts")
        ).all()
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
                "INSERT INTO recurring_series (user_id, merchant_key, merchant, cadence, "
                "expected_amount, last_date, next_date, confidence, status, dismissed, "
                "manual) "
                "SELECT 1, cadence, 'Gym', cadence, -1, now(), now(), 1, 'active', false, false "
                "FROM unnest(ARRAY['monthly', 'half_yearly']) AS cadence"
            )
        )
    command.downgrade(config, "b5e07d3f9a14")
    with get_engine().connect() as connection:
        left = connection.scalars(text("SELECT cadence FROM recurring_series")).all()
    assert left == ["monthly"]


def test_existing_data_goes_to_the_one_user_there_was(config: Config, db: Session) -> None:
    make_transaction(db, make_account(db), "-5")
    seed_categories(db)
    db.commit()
    command.downgrade(config, BEFORE_ACCOUNTS)
    with get_engine().begin() as connection:
        connection.execute(
            text(
                "INSERT INTO sync_runs (kind, status, added, modified, removed) VALUES "
                "('backup', 'succeeded', 0, 0, 0), ('csv', 'succeeded', 0, 0, 0)"
            )
        )
    command.upgrade(config, "head")
    with get_engine().connect() as connection:
        owners = {
            table: connection.scalars(text(f"SELECT DISTINCT user_id FROM {table}")).all()
            for table in ("accounts", "transactions", "categories", "plaid_category_map")
        }
        runs = connection.execute(text("SELECT kind, user_id FROM sync_runs ORDER BY kind")).all()
    assert set(map(tuple, owners.values())) == {(1,)}
    assert [tuple(run) for run in runs] == [("backup", None), ("csv", 1)]
    with system_session() as system:
        assert create_user(system, "next@example.com", "a long password").id == 2


def test_default_categories_without_a_user_are_dropped(config: Config, db: Session) -> None:
    seed_categories(db)
    db.commit()
    command.downgrade(config, BEFORE_ACCOUNTS)
    with get_engine().begin() as connection:
        connection.execute(text("DELETE FROM users"))
    command.upgrade(config, "head")
    with get_engine().connect() as connection:
        assert connection.scalar(text("SELECT count(*) FROM categories")) == 0


def test_a_second_account_blocks_going_back(config: Config, db: Session) -> None:
    create_user(db, "next@example.com", "a long password")
    db.commit()
    with pytest.raises(RuntimeError, match="allow one account"):
        command.downgrade(config, BEFORE_ACCOUNTS)


def test_hidden_spending_comes_out_of_transfers(config: Config, db: Session) -> None:
    categories = seed_categories(db)
    checking, card = make_account(db), make_account(db, type=AccountType.CREDIT)
    transfer = categories["Transfer"].id
    rows = {
        name: make_transaction(db, account, "-5", plaid_category=name, plaid_category_id=before).id
        for name, account, before in (
            ("TRANSFER_OUT_WITHDRAWAL", checking, transfer),
            ("TRANSFER_OUT_SAVINGS", checking, transfer),
            ("TRANSFER_OUT_ACCOUNT_TRANSFER", checking, transfer),
            ("TRANSFER_OUT_OTHER_TRANSFER_OUT", checking, transfer),
            ("LOAN_PAYMENTS_OTHER_PAYMENT", card, categories["Loan payment"].id),
            ("LOAN_PAYMENTS_CAR_PAYMENT", checking, categories["Loan payment"].id),
        )
    }
    db.commit()
    db.close()
    command.downgrade(config, BEFORE_HIDDEN_SPENDING)
    with get_engine().begin() as connection:
        # Older versions had no Cash category.
        connection.execute(text("DELETE FROM plaid_category_map WHERE plaid_category ~ 'WITHDR'"))
        connection.execute(text("DELETE FROM categories WHERE name = 'Cash'"))
    command.upgrade(config, "head")
    with get_engine().connect() as connection:
        found = dict(
            connection.execute(
                text(
                    "SELECT t.id, c.name FROM transactions t "
                    "LEFT JOIN categories c ON c.id = t.plaid_category_id"
                )
            ).all()
        )
    assert {name: found[id] for name, id in rows.items()} == {
        "TRANSFER_OUT_WITHDRAWAL": "Cash",
        "TRANSFER_OUT_SAVINGS": "Transfer",
        "TRANSFER_OUT_ACCOUNT_TRANSFER": "Transfer",
        "TRANSFER_OUT_OTHER_TRANSFER_OUT": None,
        "LOAN_PAYMENTS_OTHER_PAYMENT": "Credit card payment",
        "LOAN_PAYMENTS_CAR_PAYMENT": "Loan payment",
    }
