"""Edit categories and the rules that assign them."""

from collections.abc import Sequence
from datetime import date

from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import InstrumentedAttribute, Session

from tally.clock import month_start
from tally.errors import ConflictError, NotFoundError, TallyError
from tally.models import (
    Account,
    Budget,
    Category,
    CategoryRule,
    PlaidCategoryMap,
    Transaction,
    TransactionSplit,
)
from tally.models.enums import AccountType, CategoryKind, RuleField, RuleMatch
from tally.schemas import Name, PatchModel
from tally.services.categorize import fold_texts, load_rules, recategorize_all, text_matches
from tally.services.reporting import displayed_category_id, visible

# Every column that points at a category, except budgets.
REFERENCES: tuple[InstrumentedAttribute[int] | InstrumentedAttribute[int | None], ...] = (
    PlaidCategoryMap.category_id,
    CategoryRule.category_id,
    TransactionSplit.category_id,
    Transaction.user_category_id,
    Transaction.rule_category_id,
    Transaction.plaid_category_id,
)


class CategoryEdit(PatchModel):
    name: Name | None = None
    group: Name | None = None
    icon: Name | None = None
    kind: CategoryKind | None = None
    rollover: bool | None = None


class RuleEdit(PatchModel):
    field: RuleField | None = None
    match: RuleMatch | None = None
    value: Name | None = None
    category_id: int | None = None
    first: bool = False


def list_categories(db: Session) -> Sequence[Category]:
    return db.scalars(select(Category).order_by(Category.group, Category.name)).all()


def get_category(db: Session, category_id: int) -> Category:
    """Load a category and keep it from being deleted until this transaction ends."""
    category = db.get(Category, category_id, with_for_update={"read": True, "key_share": True})
    if category is None:
        raise NotFoundError("That category no longer exists.")
    return category


def check_name(db: Session, name: str, category_id: int | None = None) -> None:
    taken = db.scalar(select(Category.id).where(func.lower(Category.name) == func.lower(name)))
    if taken is not None and taken != category_id:
        raise ConflictError(f"You already have a category named {name}.")


def create_category(
    db: Session, name: str, group: str, icon: str, kind: CategoryKind, rollover_from: date | None
) -> Category:
    check_name(db, name)
    if rollover_from is not None and kind != CategoryKind.EXPENSE:
        raise TallyError("Only expense categories can roll over.")
    category = Category(name=name, group=group, icon=icon, kind=kind, rollover_from=rollover_from)
    db.add(category)
    db.flush()
    return category


def update_category(db: Session, category_id: int, edit: CategoryEdit, today: date) -> Category:
    category = get_category(db, category_id)
    if edit.name is not None:
        check_name(db, edit.name, category.id)
    kind = edit.kind or category.kind
    rollover_from = category.rollover_from
    if edit.rollover is False:
        rollover_from = None
    elif edit.rollover and rollover_from is None:
        rollover_from = month_start(today)

    if kind != CategoryKind.EXPENSE:
        if rollover_from is not None:
            raise TallyError("Only expense categories can roll over. Turn rollover off first.")
        budgeted = select(Budget.id).where(
            Budget.category_id == category.id, Budget.amount.is_not(None)
        )
        if db.scalar(budgeted.limit(1)):
            raise ConflictError(
                "This category has budgets, so it must stay an expense category. Make a new "
                "category instead, then delete this one and move everything to the new one."
            )

    category.name = edit.name or category.name
    category.group = edit.group or category.group
    category.icon = edit.icon or category.icon
    category.kind = kind
    category.rollover_from = rollover_from
    db.flush()
    return category


def delete_category(db: Session, category_id: int, replacement_id: int | None) -> None:
    """Delete a category and its budgets, moving everything else to the replacement."""
    category = db.get(Category, category_id, with_for_update=True)
    if category is None:
        raise NotFoundError("That category no longer exists.")
    if replacement_id is not None:
        if replacement_id == category_id:
            raise TallyError("Choose a different category as the replacement.")
        get_category(db, replacement_id)
        for column in REFERENCES:
            db.execute(
                update(column.class_).where(column == category_id).values({column: replacement_id})
            )
    elif any(
        db.scalar(select(column).where(column == category_id).limit(1)) for column in REFERENCES
    ):
        raise ConflictError("This category is in use. Choose a replacement for it.")
    db.execute(delete(Budget).where(Budget.category_id == category_id))
    db.delete(category)
    db.flush()


def shown_categories(db: Session) -> dict[int, int | None]:
    """The category each visible transaction shows. Splits have their own, so they are left out."""
    rows = db.execute(
        visible()
        .where(~Transaction.splits.any())
        .with_only_columns(Transaction.id, displayed_category_id())
    )
    return {id_: category_id for id_, category_id in rows}


def count_changed(db: Session, before: dict[int, int | None]) -> int:
    after = shown_categories(db)
    return sum(after.get(id_) != category_id for id_, category_id in before.items())


def get_rule(db: Session, rule_id: int) -> CategoryRule:
    rule = db.get(CategoryRule, rule_id)
    if rule is None:
        raise NotFoundError("That rule no longer exists.")
    return rule


def move_first(db: Session, rule: CategoryRule) -> None:
    """Put a rule ahead of the others, so none of them can win over it."""
    db.execute(
        update(CategoryRule)
        .where(CategoryRule.id != rule.id)
        .values(position=CategoryRule.position + 1)
    )
    rule.position = 1
    db.flush()


def create_rule(
    db: Session,
    field: RuleField,
    match: RuleMatch,
    value: str,
    category_id: int,
    *,
    first: bool = False,
) -> CategoryRule:
    """Add a rule after or before the others. The caller holds the sync lock for rule changes."""
    get_category(db, category_id)
    last = db.scalar(select(func.max(CategoryRule.position))) or 0
    rule = CategoryRule(
        position=last + 1, field=field, match=match, value=value, category_id=category_id
    )
    db.add(rule)
    db.flush()
    if first:
        move_first(db, rule)
    recategorize_all(db)
    return rule


def update_rule(db: Session, rule_id: int, edit: RuleEdit) -> CategoryRule:
    rule = get_rule(db, rule_id)
    if edit.category_id is not None:
        rule.category_id = get_category(db, edit.category_id).id
    rule.field = edit.field or rule.field
    rule.match = edit.match or rule.match
    rule.value = edit.value or rule.value
    db.flush()
    if edit.first:
        move_first(db, rule)
    recategorize_all(db)
    return rule


def delete_rule(db: Session, rule_id: int) -> None:
    db.delete(get_rule(db, rule_id))
    db.flush()
    recategorize_all(db)


def reorder_rules(db: Session, rule_ids: Sequence[int]) -> Sequence[CategoryRule]:
    rules = {rule.id: rule for rule in load_rules(db)}
    if sorted(rule_ids) != sorted(rules):
        raise ConflictError("Your rules have changed. Reload the page and try again.")
    for position, rule_id in enumerate(rule_ids, start=1):
        rules[rule_id].position = position
    db.flush()
    recategorize_all(db)
    return load_rules(db)


def count_rule_matches(db: Session, field: RuleField, match: RuleMatch, value: str) -> int:
    """Count visible transactions a rule would match, ignoring order and manual choices."""
    candidates = db.scalars(visible().where(Account.type != AccountType.LOAN))
    folded = value.casefold()
    return sum(text_matches(match, fold_texts(row)[field], folded) for row in candidates)
