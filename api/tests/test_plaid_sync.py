from concurrent.futures import Future, ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from io import StringIO

import pytest
from fake_plaid import (
    TOKEN,
    FakePlaid,
    bank_account,
    bank_transaction,
    make_item,
    make_settings,
)
from sqlalchemy import func, select, text
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.db import get_engine, user_session
from tally.errors import ConflictError
from tally.models import (
    Account,
    BalanceSnapshot,
    PlaidItem,
    RecurringSeries,
    SyncRun,
    Transaction,
    TransactionSplit,
)
from tally.models.enums import Cadence, ItemStatus, RunStatus
from tally.plaid import sync
from tally.plaid.client import LOGIN_REQUIRED, MUTATED_DURING_PAGINATION, PlaidError
from tally.services.default_categories import seed_categories
from tally.services.locks import sync_lock
from tally.services.splits import set_splits
from tally.services.transactions import get_transaction

SETTINGS = make_settings()
REVIEWED = datetime(2026, 12, 11, tzinfo=UTC)


@pytest.fixture
def plaid() -> FakePlaid:
    return FakePlaid()


def run_sync(db: Session, plaid: FakePlaid) -> list[SyncRun]:
    """Sync everything, then drop cached rows so the test sees what was saved."""
    db.commit()
    result = sync.sync_items(plaid, SETTINGS, 1)
    db.expire_all()
    return result


def find(db: Session, provider_id: str) -> Transaction:
    return db.scalars(
        select(Transaction).where(Transaction.provider_transaction_id == provider_id)
    ).one()


def split_amounts(transaction: Transaction) -> list[Decimal]:
    return [split.amount for split in transaction.splits]


def edit(db: Session, transaction: Transaction, splits: tuple[str, ...] = ()) -> int:
    """Apply every kind of user edit. Return the chosen category."""
    category_id = seed_categories(db)["Dining"].id
    transaction.user_category_id = category_id
    transaction.notes = "Lunch with Sam"
    transaction.excluded = True
    transaction.reviewed_at = REVIEWED
    set_splits(
        transaction,
        [TransactionSplit(amount=Decimal(a), category_id=category_id, note=a) for a in splits],
    )
    db.commit()
    return category_id


def test_all_pages_are_saved_with_balances_and_cursor(db: Session, plaid: FakePlaid) -> None:
    item = make_item(db)
    plaid.accounts[TOKEN] = [bank_account(), bank_account("savings", "900", name="Savings")]
    plaid.add_page(None, "c1", added=[bank_transaction("t1")], has_more=True)
    plaid.add_page("c1", "c2", added=[bank_transaction("t2", authorized_date=date(2026, 11, 30))])
    [run] = run_sync(db, plaid)

    assert (run.status, run.added) == (RunStatus.SUCCEEDED, 2)
    assert find(db, "t1").effective_date == date(2026, 12, 10)
    assert find(db, "t2").effective_date == date(2026, 11, 30)
    assert (item.cursor, item.history_complete, item.status) == ("c2", True, ItemStatus.ACTIVE)
    assert item.last_synced_at is not None
    balances = set(db.scalars(select(BalanceSnapshot.balance)))
    assert balances == {Decimal("500.00"), Decimal("900.00")}


def test_last_balance_of_the_day_wins(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    run_sync(db, plaid)
    plaid.accounts[TOKEN] = [bank_account(balance="450")]
    run_sync(db, plaid)
    assert db.scalars(select(BalanceSnapshot.balance)).all() == [Decimal("450.00")]
    assert db.scalars(select(Account.current_balance)).all() == [Decimal("450.00")]


def test_missing_balance_keeps_the_last_known_one(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    run_sync(db, plaid)
    plaid.accounts[TOKEN] = [bank_account(balance=None)]
    run_sync(db, plaid)
    assert db.scalars(select(Account.current_balance)).all() == [Decimal("500.00")]


def test_accounts_the_bank_stops_sharing_are_closed_until_they_return(
    db: Session, plaid: FakePlaid
) -> None:
    checking, savings = bank_account(), bank_account(id="savings")
    make_item(db)

    def closed() -> set[str | None]:
        run_sync(db, plaid)
        db.expire_all()
        return {a.provider_account_id for a in db.scalars(select(Account)) if a.closed_at}

    plaid.accounts[TOKEN] = [checking, savings]
    assert closed() == set()
    plaid.accounts[TOKEN] = [checking]
    assert closed() == {"savings"}
    plaid.accounts[TOKEN] = [checking, savings]
    assert closed() == set()


def test_mutation_restarts_from_the_original_cursor(db: Session, plaid: FakePlaid) -> None:
    make_item(db, cursor="c0")
    plaid.add_page("c0", "c1", added=[bank_transaction("t1")], has_more=True)
    plaid.add_page("c1", "c2", added=[bank_transaction("t2")])
    plaid.errors[TOKEN, "c1"] = [PlaidError(MUTATED_DURING_PAGINATION)]
    [run] = run_sync(db, plaid)
    assert plaid.cursors_requested == ["c0", "c1", "c0", "c1"]
    assert (run.status, run.added) == (RunStatus.SUCCEEDED, 2)


def test_endless_mutation_gives_up(db: Session, plaid: FakePlaid) -> None:
    item = make_item(db, cursor="c0")
    plaid.errors[TOKEN, "c0"] = [PlaidError(MUTATED_DURING_PAGINATION)] * 10
    [run] = run_sync(db, plaid)
    assert len(plaid.cursors_requested) == sync.MAX_FETCH_ATTEMPTS
    assert (run.status, item.cursor) == (RunStatus.FAILED, "c0")


def test_replaying_an_update_changes_nothing(db: Session, plaid: FakePlaid) -> None:
    item = make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    category_id = edit(db, find(db, "p1"), splits=("-6", "-4"))
    plaid.add_page("c1", "c2", added=[bank_transaction("t1", pending_id="p1")], removed=["p1"])
    run_sync(db, plaid)

    item.cursor = None
    run_sync(db, plaid)
    item.cursor = "c1"
    [run] = run_sync(db, plaid)

    assert (run.added, run.removed) == (0, 0)
    assert db.scalar(select(func.count()).select_from(Transaction)) == 2
    assert find(db, "p1").removed_at is not None
    posted = find(db, "t1")
    assert (posted.user_category_id, posted.reviewed_at) == (category_id, REVIEWED)
    assert split_amounts(posted) == [Decimal("-6.00"), Decimal("-4.00")]


def test_changes_across_pages_resolve_to_the_latest(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    plaid.add_page(
        None, "c1", added=[bank_transaction("t1"), bank_transaction("t2")], has_more=True
    )
    plaid.add_page("c1", "c2", modified=[bank_transaction("t1", "-12")], removed=["t2"])
    run_sync(db, plaid)
    assert db.scalars(select(Transaction.amount)).all() == [Decimal("-12.00")]


def test_modified_updates_the_original_but_not_user_edits(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("t1")])
    run_sync(db, plaid)
    category_id = edit(db, find(db, "t1"))
    plaid.add_page(
        "c1",
        "c2",
        modified=[bank_transaction("t1", "-11", merchant="Corner", category="FOOD_AND_DRINK")],
    )
    run_sync(db, plaid)
    row = find(db, "t1")
    assert (row.amount, row.merchant) == (Decimal("-11.00"), "Corner")
    assert row.plaid_category_id is not None
    assert (row.user_category_id, row.notes) == (category_id, "Lunch with Sam")
    assert (row.excluded, row.reviewed_at) == (True, REVIEWED)


def test_modified_amount_adjusts_splits_and_returns_to_review(
    db: Session, plaid: FakePlaid
) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("t1")])
    run_sync(db, plaid)
    edit(db, find(db, "t1"), splits=("-6", "-4"))
    plaid.add_page("c1", "c2", modified=[bank_transaction("t1", "-12")])
    run_sync(db, plaid)
    row = find(db, "t1")
    assert split_amounts(row) == [Decimal("-8.00"), Decimal("-4.00")]
    assert row.reviewed_at is None


def test_edits_carry_from_pending_to_posted_once(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    category_id = edit(db, find(db, "p1"), splits=("-6", "-4"))
    plaid.add_page("c1", "c2", added=[bank_transaction("t1", pending_id="p1")], removed=["p1"])
    run_sync(db, plaid)

    assert find(db, "p1").removed_at is not None
    posted = find(db, "t1")
    assert (posted.user_category_id, posted.notes) == (category_id, "Lunch with Sam")
    assert (posted.excluded, posted.reviewed_at) == (True, REVIEWED)
    assert split_amounts(posted) == [Decimal("-6.00"), Decimal("-4.00")]
    assert [split.note for split in posted.splits] == ["-6", "-4"]

    posted.notes, posted.user_category_id, posted.excluded = "", None, False
    set_splits(posted, [])
    plaid.add_page("c2", "c3", modified=[bank_transaction("t1", pending_id="p1", merchant="New")])
    run_sync(db, plaid)
    posted = find(db, "t1")
    assert (posted.merchant, posted.notes, posted.user_category_id) == ("New", "", None)
    assert (posted.excluded, posted.splits) == (False, [])


@pytest.mark.parametrize(
    ("posted_amount", "expected"), [("-13", ["-9", "-4"]), ("-3", []), ("10", [])]
)
def test_carry_over_with_a_new_amount_adjusts_or_drops_splits(
    db: Session, plaid: FakePlaid, posted_amount: str, expected: list[str]
) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    category_id = edit(db, find(db, "p1"), splits=("-6", "-4"))
    plaid.add_page("c1", "c2", added=[bank_transaction("t1", posted_amount, pending_id="p1")])
    run_sync(db, plaid)
    posted = find(db, "t1")
    assert posted.amount == Decimal(posted_amount)
    assert split_amounts(posted) == [Decimal(amount) for amount in expected]
    assert (posted.reviewed_at, posted.user_category_id) == (None, category_id)


def test_edits_survive_when_pending_is_removed_in_an_earlier_sync(
    db: Session, plaid: FakePlaid
) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    category_id = edit(db, find(db, "p1"))
    plaid.add_page("c1", "c2", removed=["p1"])
    [run] = run_sync(db, plaid)
    assert run.removed == 1
    assert find(db, "p1").removed_at is not None

    plaid.add_page("c2", "c3", added=[bank_transaction("t1", pending_id="p1")])
    run_sync(db, plaid)
    assert find(db, "t1").user_category_id == category_id


def test_edits_carry_over_when_removal_and_posting_are_on_different_pages(
    db: Session, plaid: FakePlaid
) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    category_id = edit(db, find(db, "p1"))
    plaid.add_page("c1", "c2", removed=["p1"], has_more=True)
    plaid.add_page("c2", "c3", added=[bank_transaction("t1", pending_id="p1")])
    run_sync(db, plaid)
    assert find(db, "t1").user_category_id == category_id


def test_pending_and_posted_in_one_update_show_only_the_posted_row(
    db: Session, plaid: FakePlaid
) -> None:
    make_item(db)
    posted = bank_transaction("t1", pending_id="p1")
    plaid.add_page(None, "c1", added=[posted, bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    visible = select(Transaction.provider_transaction_id).where(Transaction.removed_at.is_(None))
    assert db.scalars(visible).all() == ["t1"]


def wait_until_blocked(future: Future[list[SyncRun]]) -> bool:
    """Ask Postgres until the sync is waiting for a lock. False if it finished without waiting."""
    waiting = text(
        "SELECT count(*) FROM pg_stat_activity "
        "WHERE datname = current_database() AND wait_event_type = 'Lock'"
    )
    with get_engine().connect().execution_options(isolation_level="AUTOCOMMIT") as connection:
        while not future.done():
            if connection.scalar(waiting):
                return True
    return False


@pytest.mark.parametrize("posting", [False, True], ids=["modified", "carry-over"])
def test_splits_being_saved_during_a_sync_still_add_up(
    db: Session, plaid: FakePlaid, posting: bool
) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    if posting:
        plaid.add_page("c1", "c2", added=[bank_transaction("t1", "-12", pending_id="p1")])
    else:
        plaid.add_page("c1", "c2", modified=[bank_transaction("p1", "-12", pending=True)])
    transaction_id = find(db, "p1").id
    db.commit()

    with ThreadPoolExecutor(max_workers=1) as pool, user_session(1) as user:
        transaction = get_transaction(user, transaction_id)
        set_splits(transaction, [TransactionSplit(amount=Decimal(a)) for a in ("-6", "-4")])
        user.flush()
        future = pool.submit(sync.sync_items, plaid, SETTINGS, 1)
        assert wait_until_blocked(future)
        user.commit()
        [run] = future.result(timeout=10)

    assert run.status == RunStatus.SUCCEEDED
    row = find(db, "t1" if posting else "p1")
    assert row.amount == Decimal("-12.00")
    assert split_amounts(row) == [Decimal("-8.00"), Decimal("-4.00")]


def test_crash_while_saving_leaves_the_bank_unchanged(
    db: Session,
    plaid: FakePlaid,
    monkeypatch: pytest.MonkeyPatch,
    logs: StringIO,
) -> None:
    item = make_item(db, cursor="c0")
    plaid.add_page("c0", "c1", added=[bank_transaction("t1")])

    detail = "Corner Market -10"

    def crash(db: Session, today: date) -> None:
        raise RuntimeError(detail)

    with monkeypatch.context() as patch:
        patch.setattr(sync, "refresh_recurring", crash)
        [run] = run_sync(db, plaid)
    assert run.status == RunStatus.FAILED
    assert run.error is not None
    assert detail not in run.error + logs.getvalue()
    assert (item.cursor, item.last_synced_at) == ("c0", None)
    for table in (Transaction, Account, BalanceSnapshot):
        assert db.scalar(select(func.count()).select_from(table)) == 0

    [run] = run_sync(db, plaid)
    assert (run.status, item.status) == (RunStatus.SUCCEEDED, ItemStatus.ACTIVE)


def test_sync_reports_a_conflict_while_another_is_running(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    with sync_lock(1), pytest.raises(ConflictError):
        sync.sync_items(plaid, SETTINGS, 1)
    assert db.scalar(select(func.count()).select_from(SyncRun)) == 0


def test_one_failing_bank_does_not_stop_the_others(db: Session, plaid: FakePlaid) -> None:
    first, second = make_item(db, "bad"), make_item(db, "good")
    plaid.errors["bad", None] = [PlaidError(LOGIN_REQUIRED)]
    plaid.accounts["good"] = [bank_account("other")]
    plaid.add_page(None, "g1", token="good", added=[bank_transaction("t1", account_id="other")])
    failed, succeeded = run_sync(db, plaid)
    assert (failed.status, succeeded.status) == (RunStatus.FAILED, RunStatus.SUCCEEDED)
    assert failed.error == "This bank needs you to log in again."
    assert (first.status, second.status) == (ItemStatus.LOGIN_REQUIRED, ItemStatus.ACTIVE)
    assert find(db, "t1").amount == Decimal("-10.00")


def test_removed_banks_are_not_synced(db: Session, plaid: FakePlaid) -> None:
    make_item(db, removed_at=REVIEWED, status=ItemStatus.REMOVED)
    assert run_sync(db, plaid) == []


def test_a_posted_charge_stays_with_its_bill(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("p1", pending=True)])
    run_sync(db, plaid)
    pending = find(db, "p1")
    series = RecurringSeries(
        merchant_key=f"#{pending.id}",
        merchant="Pending Name",
        cadence=Cadence.MONTHLY,
        expected_amount=pending.amount,
        last_date=pending.bank_date,
        next_date=pending.bank_date + timedelta(days=30),
        confidence=1,
        manual=True,
    )
    db.add(series)
    db.flush()
    pending.recurring_series_id = series.id
    db.commit()
    posted = bank_transaction("t1", pending_id="p1", merchant="Posted Name")
    plaid.add_page("c1", "c2", added=[posted], removed=["p1"])
    run_sync(db, plaid)
    assert find(db, "t1").recurring_series_id == series.id


def test_history_stays_complete_once_reported(db: Session, plaid: FakePlaid) -> None:
    item = make_item(db)
    plaid.add_page(None, None, history_complete=False)
    run_sync(db, plaid)
    assert (item.cursor, item.history_complete) == (None, False)
    plaid.add_page(None, "c1", history_complete=True)
    run_sync(db, plaid)
    plaid.add_page("c1", "c2", history_complete=False)
    run_sync(db, plaid)
    assert (item.cursor, item.history_complete) == ("c2", True)


def test_tokens_never_reach_logs_or_runs(db: Session, plaid: FakePlaid, logs: StringIO) -> None:
    make_item(db)
    plaid.errors[TOKEN, None] = [RuntimeError(f"bad token {TOKEN}")]
    [run] = run_sync(db, plaid)
    assert run.error is not None
    assert TOKEN not in logs.getvalue() + run.error
    stored = db.scalars(select(PlaidItem.encrypted_access_token)).one()
    assert TOKEN not in stored


def test_borrowed_money_is_not_income(db: Session, plaid: FakePlaid) -> None:
    transfer = seed_categories(db)["Transfer"]
    make_item(db)
    loan = bank_transaction("t1", "10000", category="LOAN_DISBURSEMENTS_PERSONAL")
    plaid.add_page(None, "c1", added=[loan])
    run_sync(db, plaid)
    assert find(db, "t1").plaid_category_id == transfer.id


def test_pending_row_returns_when_its_posted_version_is_withdrawn(
    db: Session, plaid: FakePlaid
) -> None:
    make_item(db)
    pending = bank_transaction("p1", pending=True)
    plaid.add_page(None, "c1", added=[pending, bank_transaction("t1", pending_id="p1")])
    plaid.add_page("c1", "c2", removed=["t1"], added=[pending])
    run_sync(db, plaid)
    run_sync(db, plaid)
    assert find(db, "t1").removed_at is not None
    assert find(db, "p1").removed_at is None


def test_another_failure_does_not_hide_that_a_login_is_needed(
    db: Session, plaid: FakePlaid
) -> None:
    item = make_item(db)
    plaid.errors["access-secret-1", None] = [PlaidError(LOGIN_REQUIRED), PlaidError("OFFLINE")]
    run_sync(db, plaid)
    run_sync(db, plaid)
    assert item.status == ItemStatus.LOGIN_REQUIRED
    run_sync(db, plaid)
    assert item.status == ItemStatus.ACTIVE


def test_rows_the_bank_sends_again_unchanged_are_not_counted(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    plaid.add_page(None, "c1", added=[bank_transaction("a"), bank_transaction("b")])
    run_sync(db, plaid)
    plaid.add_page("c1", "c2", modified=[bank_transaction("a"), bank_transaction("b", "-11")])
    [run] = run_sync(db, plaid)
    assert (run.added, run.modified) == (0, 1)


def test_history_from_a_new_bank_arrives_reviewed(db: Session, plaid: FakePlaid) -> None:
    make_item(db)
    this_month = utc_now().date().replace(day=1)
    plaid.add_page(
        None,
        "c1",
        added=[
            bank_transaction("old", posted_date=this_month - timedelta(days=1)),
            bank_transaction("new", posted_date=this_month),
        ],
    )
    run_sync(db, plaid)
    assert find(db, "old").reviewed_at is not None
    assert find(db, "new").reviewed_at is None
