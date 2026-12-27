from collections.abc import Iterable, Mapping, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.models import Account, CategoryRule, PlaidCategoryMap, Transaction
from tally.models.enums import AccountType, RuleField, RuleMatch

CARD_PAYMENT = "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"


def load_rules(db: Session) -> Sequence[CategoryRule]:
    return db.scalars(select(CategoryRule).order_by(CategoryRule.position, CategoryRule.id)).all()


def fold_texts(transaction: Transaction) -> dict[RuleField, str]:
    """The texts rules look at, folded once because every rule compares them."""
    description = transaction.description.casefold()
    merchant = transaction.merchant.casefold() if transaction.merchant else description
    return {RuleField.MERCHANT: merchant, RuleField.DESCRIPTION: description}


def text_matches(match: RuleMatch, text: str, value: str) -> bool:
    """Both texts are already folded."""
    if match == RuleMatch.EQUALS:
        return text == value
    if match == RuleMatch.STARTS_WITH:
        return text.startswith(value)
    return value in text


def map_plaid_category(detailed: str | None, mapping: Mapping[str, int]) -> int | None:
    """Look up a detailed Plaid category, then its longest known prefix (its primary category)."""
    if not detailed:
        return None
    parts = detailed.split("_")
    for length in range(len(parts), 0, -1):
        category_id = mapping.get("_".join(parts[:length]))
        if category_id is not None:
            return category_id
    return None


def categorize(db: Session, transactions: Iterable[Transaction]) -> None:
    """Recalculate the derived categories. Manual choices live in another column."""
    rules = [
        (RuleField(rule.field), rule.match, rule.value.casefold(), rule.category_id)
        for rule in load_rules(db)
    ]
    mapping = {row.plaid_category: row.category_id for row in db.scalars(select(PlaidCategoryMap))}
    cards = set(db.scalars(select(Account.id).where(Account.type == AccountType.CREDIT)))
    for transaction in transactions:
        detailed = transaction.plaid_category
        # Seen from the card, every loan payment pays off the card, however the bank labels it.
        if transaction.account_id in cards and detailed and detailed.startswith("LOAN_PAYMENTS"):
            detailed = CARD_PAYMENT
        transaction.plaid_category_id = map_plaid_category(detailed, mapping)
        texts = fold_texts(transaction)
        transaction.rule_category_id = next(
            (
                category_id
                for field, match, value, category_id in rules
                if text_matches(match, texts[field], value)
            ),
            None,
        )


def recategorize_all(db: Session) -> None:
    categorize(db, db.scalars(select(Transaction)))
