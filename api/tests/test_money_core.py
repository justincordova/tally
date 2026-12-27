from decimal import Decimal

import pytest
from factories import make_account, make_transaction
from sqlalchemy import func, select, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from tally.clock import utc_now
from tally.db import get_engine
from tally.errors import ConflictError, TallyError
from tally.models import CategoryRule, PlaidCategoryMap, TransactionSplit
from tally.models.enums import AccountType, RuleField, RuleMatch
from tally.services.categorize import categorize, map_plaid_category
from tally.services.default_categories import seed_categories
from tally.services.locks import sync_lock, take_lock
from tally.services.reporting import reporting_lines
from tally.services.splits import change_amount, set_splits


def totals(db: Session) -> dict[str, Decimal]:
    lines = reporting_lines()
    rows = db.execute(select(lines.c.kind, func.sum(lines.c.amount)).group_by(lines.c.kind))
    return {kind: total for kind, total in rows}


def test_refund_reduces_spending(db: Session) -> None:
    dining = seed_categories(db)["Dining"]
    account = make_account(db)
    make_transaction(db, account, "-100", user_category_id=dining.id)
    make_transaction(db, account, "30", user_category_id=dining.id)
    assert totals(db) == {"expense": Decimal("-70.00")}


def test_uncategorized_money_counts_by_direction(db: Session) -> None:
    account = make_account(db)
    make_transaction(db, account, "-80")
    make_transaction(db, account, "2000")
    assert totals(db) == {"expense": Decimal("-80.00"), "income": Decimal("2000.00")}


def test_loan_payment_counts_once_even_when_a_rule_matches(db: Session) -> None:
    mortgage = seed_categories(db)["Mortgage"]
    checking, loan = make_account(db), make_account(db, name="Loan", type=AccountType.LOAN)
    make_transaction(db, checking, "-1450", rule_category_id=mortgage.id)
    make_transaction(db, loan, "1450", rule_category_id=mortgage.id)
    assert totals(db) == {"expense": Decimal("-1450.00"), "transfer": Decimal("1450.00")}


def test_excluded_removed_hidden_and_foreign_rows_do_not_count(db: Session) -> None:
    account = make_account(db)
    make_transaction(db, account, "-1", excluded=True)
    make_transaction(db, account, "-2", removed_at=func.now())
    make_transaction(db, make_account(db, hidden=True), "-3")
    make_transaction(db, make_account(db, currency="EUR"), "-4")
    assert totals(db) == {}


def test_splits_replace_the_original_in_totals(db: Session) -> None:
    categories = seed_categories(db)
    transaction = make_transaction(db, make_account(db), "-100")
    set_splits(
        transaction,
        [
            TransactionSplit(category_id=categories["Dining"].id, amount=Decimal("-60")),
            TransactionSplit(category_id=categories["Transfer"].id, amount=Decimal("-40")),
        ],
    )
    db.flush()
    assert totals(db) == {"expense": Decimal("-60.00"), "transfer": Decimal("-40.00")}


@pytest.mark.parametrize("parts", [["-60", "-39.99"], ["-100"], ["-120", "20"], ["-100", "0"]])
def test_invalid_splits_are_rejected(db: Session, parts: list[str]) -> None:
    transaction = make_transaction(db, make_account(db), "-100")
    with pytest.raises(TallyError):
        set_splits(transaction, [TransactionSplit(amount=Decimal(part)) for part in parts])


@pytest.mark.parametrize(
    ("posted", "expected"),
    [("-120", ["-80", "-40"]), ("-30", []), ("-100", ["-60", "-40"])],
)
def test_amount_change_keeps_splits_exact(db: Session, posted: str, expected: list[str]) -> None:
    transaction = make_transaction(db, make_account(db), "-100")
    set_splits(transaction, [TransactionSplit(amount=Decimal(a)) for a in ("-60", "-40")])
    change_amount(transaction, Decimal(posted))
    assert [split.amount for split in transaction.splits] == [Decimal(a) for a in expected]


def test_first_matching_rule_wins_and_manual_choice_is_untouched(db: Session) -> None:
    categories = seed_categories(db)
    for position, name in ((2, "Shopping"), (1, "Groceries")):
        db.add(
            CategoryRule(
                position=position,
                field=RuleField.MERCHANT,
                match=RuleMatch.CONTAINS,
                value="MARKET",
                category_id=categories[name].id,
            )
        )
    transaction = make_transaction(
        db, make_account(db), "-5", merchant="Corner Market", user_category_id=categories["Gas"].id
    )
    categorize(db, [transaction])
    assert transaction.rule_category_id == categories["Groceries"].id
    assert transaction.user_category_id == categories["Gas"].id


def test_plaid_category_falls_back_to_its_primary() -> None:
    mapping = {"LOAN_PAYMENTS": 1, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT": 2}
    assert map_plaid_category("LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", mapping) == 2
    assert map_plaid_category("LOAN_PAYMENTS_CAR_PAYMENT", mapping) == 1
    assert map_plaid_category("SOMETHING_NEW", mapping) is None


def test_sync_lock_blocks_a_second_holder_and_releases_on_error(db: Session) -> None:
    with pytest.raises(ConflictError), sync_lock(1), sync_lock(1):
        pass
    with pytest.raises(RuntimeError), sync_lock(1):
        raise RuntimeError
    with sync_lock(1):
        pass


def test_common_bank_categories_land_where_people_expect(db: Session) -> None:
    names = {category.id: name for name, category in seed_categories(db).items()}
    mapping = {row.plaid_category: row.category_id for row in db.scalars(select(PlaidCategoryMap))}
    expected = {
        "GENERAL_SERVICES_AUTOMOTIVE": "Car maintenance",
        "PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS": "Gym and fitness",
        "MEDICAL_VETERINARY_SERVICES": "Pets",
        "GOVERNMENT_AND_NON_PROFIT_TAX_PAYMENT": "Taxes",
        "INCOME_TAX_REFUND": "Other income",
        "FOOD_AND_DRINK_FAST_FOOD": "Dining",
    }
    found = {key: names[map_plaid_category(key, mapping) or 0] for key in expected}
    assert found == expected


def test_waiting_for_the_lock_hides_no_other_database_error() -> None:
    with get_engine().connect() as connection:
        connection.execute(text("SET LOCAL statement_timeout = 50"))
        with sync_lock(1), pytest.raises(OperationalError, match="statement timeout"):
            take_lock(connection, 1, wait=True)


def test_uncategorized_money_into_a_card_is_a_payment(db: Session) -> None:
    card = make_account(db, type=AccountType.CREDIT)
    make_transaction(db, card, "200")
    make_transaction(db, card, "-30")
    assert totals(db) == {"transfer": Decimal(200), "expense": Decimal(-30)}


@pytest.mark.parametrize(
    ("before", "after", "reviewed"),
    [("-10", "-14", True), ("-10", "-16", False), ("-100", "-120", True), ("-100", "-130", False)],
)
def test_only_a_large_change_goes_back_to_review(
    db: Session, before: str, after: str, reviewed: bool
) -> None:
    row = make_transaction(db, make_account(db), before, reviewed_at=utc_now())
    change_amount(row, Decimal(after))
    assert (row.reviewed_at is not None) == reviewed
