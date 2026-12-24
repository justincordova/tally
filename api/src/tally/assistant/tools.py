"""Everything the assistant can do. Tools only read; a suggestion is saved by the user, not here.

SQL and Python do the math, so the model only repeats numbers it was given.
"""

from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from tally.assistant.settings import Access
from tally.clock import add_months, month_start
from tally.errors import NotFoundError, TallyError
from tally.models import Category, Transaction
from tally.models.enums import LIABILITY_TYPES, CategoryKind, RuleField, RuleMatch, SeriesStatus
from tally.recurring.service import list_series
from tally.schemas import Money, Month, Name, format_money
from tally.services import accounts, budgets, category_admin, transactions
from tally.services.categorize import load_rules
from tally.services.net_worth import net_worth_history
from tally.services.reporting import reporting_lines, visible

MAX_ROWS = 50


class BudgetProposal(BaseModel):
    kind: Literal["budget"] = "budget"
    category_id: int
    category: str
    month: Month
    amount: Money
    previous_amount: Money | None


class CategoryProposal(BaseModel):
    kind: Literal["category"] = "category"
    transaction_id: int
    merchant: str
    date: date
    amount: Money
    currency: str
    category_id: int
    category: str
    previous_category: str | None


class RuleProposal(BaseModel):
    kind: Literal["rule"] = "rule"
    field: RuleField
    match: RuleMatch
    value: str
    category_id: int
    category: str
    matches: int


Proposal = BudgetProposal | CategoryProposal | RuleProposal


@dataclass(frozen=True, slots=True)
class Context:
    db: Session
    today: date
    access: Access


class ToolInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class NoInput(ToolInput):
    pass


class MonthInput(ToolInput):
    month: Month | None = Field(default=None, description="Leave out for the current month.")


class SearchInput(ToolInput):
    search: str = Field(
        default="", max_length=200, description="Text in the merchant or description."
    )
    category_id: int | None = None
    uncategorized: bool = False
    date_from: date | None = None
    date_to: date | None = None
    amount_min: Money | None = Field(
        default=None, description="Signed. Spending is negative, so -50.00 is $50 spent."
    )
    amount_max: Money | None = None
    limit: int = Field(default=20, ge=1, le=MAX_ROWS)


class TotalsInput(ToolInput):
    date_from: date
    date_to: date
    group_by: Literal["category", "merchant", "month"]
    kind: Literal["spending", "income"] = "spending"
    category_id: int | None = Field(default=None, description="Count only this category.")
    search: str = Field(
        default="", max_length=200, description="Count only merchants containing this text."
    )


class SuggestBudgetInput(ToolInput):
    category_id: int
    amount: Money = Field(description="The new monthly budget, such as 300.00.")
    month: Month | None = Field(
        default=None, description="The first month it applies to. Leave out for this month."
    )


class SuggestCategoryInput(ToolInput):
    transaction_id: int
    category_id: int


class SuggestRuleInput(ToolInput):
    field: RuleField = RuleField.MERCHANT
    match: RuleMatch = RuleMatch.CONTAINS
    value: Name
    category_id: int


def money(value: Decimal | None) -> str | None:
    return None if value is None else format_money(value)


def find_category(db: Session, category_id: int) -> Category:
    category = db.get(Category, category_id)
    if category is None:
        raise NotFoundError("No category has that id. Use list_categories.")
    return category


def read_budgets(context: Context, query: MonthInput) -> Any:
    month = query.month or month_start(context.today)
    result = budgets.read_month(context.db, month, context.today)
    # Spending without a budget is transaction data, so it follows that switch.
    sees_all = context.access.transactions
    return {
        "month": f"{month:%Y-%m}",
        "available_including_carryover": money(result.available),
        "spent_from_budgets": money(result.net_spending),
        "left": money(result.left),
        "spent_outside_budgets": money(result.unbudgeted_spending) if sees_all else "not shared",
        "categories": [
            {
                "category_id": row.category.id,
                "name": row.category.name,
                "spent": money(row.net_spending),
                "budget": money(row.budget),
                "carried_over": money(row.carry),
                "left": money(row.left),
            }
            for row in result.categories
            if row.budget is not None or (sees_all and row.net_spending)
        ],
    }


def search_transactions(context: Context, query: SearchInput) -> Any:
    rows, cursor = transactions.list_transactions(
        context.db, transactions.TransactionQuery(**query.model_dump())
    )
    names = {row.id: row.name for row in category_admin.list_categories(context.db)}
    return {
        "transactions": [
            {
                "id": row.id,
                "date": row.effective_date.isoformat(),
                "merchant": row.merchant or row.description,
                "amount": money(row.amount),
                "currency": row.account.currency,
                "category": names.get(transactions.displayed_category(row)[0] or 0),
                "split_into": [
                    {"category": names.get(split.category_id or 0), "amount": money(split.amount)}
                    for split in row.splits
                ],
                "pending": row.pending,
                "excluded_from_totals": row.excluded,
            }
            for row in rows
        ],
        "more_exist": cursor is not None,
    }


def read_totals(context: Context, query: TotalsInput) -> Any:
    if query.date_to < query.date_from:
        raise TallyError("date_to must not be before date_from.")
    lines = reporting_lines()
    merchant = func.coalesce(func.nullif(Transaction.merchant, ""), Transaction.description)
    group = {
        "category": func.coalesce(Category.name, "Uncategorized"),
        "merchant": merchant,
        "month": func.to_char(lines.c.date, "YYYY-MM"),
    }[query.group_by]
    kind, sign = (
        (CategoryKind.EXPENSE, -1) if query.kind == "spending" else (CategoryKind.INCOME, 1)
    )
    if query.category_id is not None:
        category = find_category(context.db, query.category_id)
        if category.kind == CategoryKind.TRANSFER:
            raise TallyError("Transfers are not in totals. Use search_transactions instead.")
        if category.kind != kind:
            raise TallyError(f"{category.name} is an {category.kind} category. Change kind.")
    total = func.sum(lines.c.amount * sign)
    statement = (
        select(
            group.label("name"),
            total.label("total"),
            func.count(lines.c.transaction_id.distinct()).label("transactions"),
            func.sum(total).over().label("grand_total"),
        )
        .join(Transaction, Transaction.id == lines.c.transaction_id)
        .outerjoin(Category, Category.id == lines.c.category_id)
        .where(lines.c.kind == kind, lines.c.date.between(query.date_from, query.date_to))
        .group_by(group)
        .order_by(group.desc() if query.group_by == "month" else total.desc())
        .limit(MAX_ROWS + 1)
    )
    if query.category_id is not None:
        statement = statement.where(lines.c.category_id == query.category_id)
    if query.search:
        statement = statement.where(merchant.icontains(query.search, autoescape=True))
    rows = context.db.execute(statement).all()
    grand_total = rows[0].grand_total if rows else Decimal(0)
    return {
        "total": money(grand_total),
        "average_per_month": money(monthly_average(grand_total, query, context.today)),
        "groups": [
            {"name": row.name, "total": money(row.total), "transactions": row.transactions}
            for row in rows[:MAX_ROWS]
        ],
        "more_groups_exist": len(rows) > MAX_ROWS,
        "note": "Transfers, excluded transactions, hidden accounts, and accounts not in US "
        "dollars are left out. The average is only given for whole months that have ended.",
    }


def monthly_average(total: Decimal, query: TotalsInput, today: date) -> Decimal | None:
    """Null for part of a month, because dividing by it would make the average too low."""
    if query.date_to >= today:
        return None
    start, after = query.date_from, query.date_to + timedelta(days=1)
    if start.day != 1 or after.day != 1:
        return None
    return total / ((after.year - start.year) * 12 + after.month - start.month)


def read_accounts(context: Context, _: NoInput) -> Any:
    history = net_worth_history(context.db, context.today, context.today)
    return {
        "net_worth": money(history[-1].amount) if history else None,
        "accounts": [
            {
                "name": row.name,
                "type": row.type,
                "balance": money(row.current_balance),
                "balance_is_owed": row.type in LIABILITY_TYPES,
                "currency": row.currency,
            }
            for row in accounts.list_accounts(context.db)
            if not row.hidden and row.closed_at is None
        ],
    }


def read_bills(context: Context, _: NoInput) -> Any:
    return [
        {
            "merchant": row.merchant,
            "repeats": row.cadence,
            "amount": money(row.expected_amount),
            "next_date": row.next_date.isoformat(),
            "previous_amount": money(row.previous_amount),
            "price_changed_on": row.price_changed_on and row.price_changed_on.isoformat(),
        }
        for row in list_series(context.db)
        if row.status == SeriesStatus.ACTIVE and not row.dismissed
    ]


def list_categories(context: Context, _: NoInput) -> Any:
    return [
        {"id": row.id, "name": row.name, "group": row.group, "kind": row.kind}
        for row in category_admin.list_categories(context.db)
    ]


def list_rules(context: Context, _: NoInput) -> Any:
    return [
        {
            "field": rule.field,
            "match": rule.match,
            "value": rule.value,
            "category_id": rule.category_id,
        }
        for rule in load_rules(context.db)
    ]


def suggest_budget(context: Context, query: SuggestBudgetInput) -> BudgetProposal:
    category = find_category(context.db, query.category_id)
    if category.kind != CategoryKind.EXPENSE:
        raise TallyError("Only spending categories can have a budget.")
    if query.amount < 0:
        raise TallyError("A budget can't be negative.")
    month = query.month or month_start(context.today)
    if not month_start(context.today) <= month <= add_months(month_start(context.today), 12):
        raise TallyError("Suggest a budget for this month or one in the next year.")
    current = next(
        row.budget
        for row in budgets.read_month(context.db, month, context.today).categories
        if row.category.id == category.id
    )
    if current == query.amount:
        raise TallyError("That is already the budget.")
    return BudgetProposal(
        category_id=category.id,
        category=category.name,
        month=month,
        amount=query.amount,
        previous_amount=current,
    )


def suggest_category(context: Context, query: SuggestCategoryInput) -> CategoryProposal:
    category = find_category(context.db, query.category_id)
    row = context.db.scalar(visible().where(Transaction.id == query.transaction_id))
    if row is None:
        raise NotFoundError("No transaction has that id. Use search_transactions.")
    transactions.reject_loan(row)
    if row.splits:
        raise TallyError("That transaction is split, so the user has to edit the split.")
    current_id, _ = transactions.displayed_category(row)
    if current_id == category.id:
        raise TallyError("It already has that category.")
    return CategoryProposal(
        transaction_id=row.id,
        merchant=row.merchant or row.description,
        date=row.effective_date,
        amount=row.amount,
        currency=row.account.currency,
        category_id=category.id,
        category=category.name,
        previous_category=find_category(context.db, current_id).name if current_id else None,
    )


def suggest_rule(context: Context, query: SuggestRuleInput) -> RuleProposal:
    category = find_category(context.db, query.category_id)
    return RuleProposal(
        field=query.field,
        match=query.match,
        value=query.value,
        category_id=category.id,
        category=category.name,
        matches=category_admin.count_rule_matches(
            context.db, query.field, query.match, query.value
        ),
    )


@dataclass(frozen=True, slots=True)
class Tool:
    description: str
    # Shown to the user while the tool runs.
    label: str
    input: type[ToolInput]
    run: Callable[[Context, Any], Any]
    area: Literal["transactions", "budgets", "accounts", "bills"] | None = None


TOOLS = {
    "read_budgets": Tool(
        "Budgets for one month: spent, budget, and left for each category.",
        "Reading your budgets",
        MonthInput,
        read_budgets,
        "budgets",
    ),
    "search_transactions": Tool(
        "Find single transactions, newest first. For sums, use read_totals.",
        "Searching your transactions",
        SearchInput,
        search_transactions,
        "transactions",
    ),
    "read_totals": Tool(
        "Add up spending or income between two dates, by category, merchant, or month. "
        "Also gives the grand total and monthly average.",
        "Adding up your transactions",
        TotalsInput,
        read_totals,
        "transactions",
    ),
    "read_accounts": Tool(
        "Account balances and net worth today.",
        "Checking your accounts",
        NoInput,
        read_accounts,
        "accounts",
    ),
    "read_bills": Tool(
        "Recurring bills and subscriptions, with the next expected date and price changes.",
        "Checking your bills",
        NoInput,
        read_bills,
        "bills",
    ),
    "list_categories": Tool(
        "Every category with its id.", "Looking up your categories", NoInput, list_categories
    ),
    "list_rules": Tool(
        "The rules that set categories automatically.",
        "Looking up your rules",
        NoInput,
        list_rules,
        "transactions",
    ),
    "suggest_budget": Tool(
        "Show the user a budget change they can apply. Nothing changes until they do.",
        "Preparing a suggestion",
        SuggestBudgetInput,
        suggest_budget,
        "budgets",
    ),
    "suggest_category": Tool(
        "Show the user a new category for one transaction, which they can apply.",
        "Preparing a suggestion",
        SuggestCategoryInput,
        suggest_category,
        "transactions",
    ),
    "suggest_rule": Tool(
        "Show the user a rule that gives matching transactions a category, now and in future. "
        "They can apply it.",
        "Preparing a suggestion",
        SuggestRuleInput,
        suggest_rule,
        "transactions",
    ),
}


def allowed_tools(access: Access) -> dict[str, Tool]:
    return {
        name: tool
        for name, tool in TOOLS.items()
        if tool.area is None or getattr(access, tool.area)
    }


def definitions(tools: dict[str, Tool]) -> list[dict[str, Any]]:
    return [
        {
            "name": name,
            "description": tool.description,
            "input_schema": tool.input.model_json_schema(),
        }
        for name, tool in tools.items()
    ]
