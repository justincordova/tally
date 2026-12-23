from collections.abc import Iterable, Mapping, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.models import CategoryRule, PlaidCategoryMap, Transaction
from tally.models.enums import RuleField, RuleMatch


def load_rules(db: Session) -> Sequence[CategoryRule]:
    return db.scalars(select(CategoryRule).order_by(CategoryRule.position, CategoryRule.id)).all()


def rule_matches(rule: CategoryRule, transaction: Transaction) -> bool:
    if rule.field == RuleField.MERCHANT:
        text = transaction.merchant or transaction.description
    else:
        text = transaction.description
    text, value = text.casefold(), rule.value.casefold()
    match rule.match:
        case RuleMatch.EQUALS:
            return text == value
        case RuleMatch.STARTS_WITH:
            return text.startswith(value)
        case _:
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
    rules = load_rules(db)
    mapping = {row.plaid_category: row.category_id for row in db.scalars(select(PlaidCategoryMap))}
    for transaction in transactions:
        transaction.plaid_category_id = map_plaid_category(transaction.plaid_category, mapping)
        transaction.rule_category_id = next(
            (rule.category_id for rule in rules if rule_matches(rule, transaction)), None
        )


def recategorize_all(db: Session) -> None:
    categorize(db, db.scalars(select(Transaction)))
