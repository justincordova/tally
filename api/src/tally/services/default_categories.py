from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.models import Category, PlaidCategoryMap
from tally.models.enums import CategoryKind

EXPENSE, INCOME, TRANSFER = CategoryKind.EXPENSE, CategoryKind.INCOME, CategoryKind.TRANSFER

# name, group, icon, kind, Plaid categories. A Plaid primary category is the fallback for any
# detailed category that is not listed.
DEFAULTS: list[tuple[str, str, str, CategoryKind, list[str]]] = [
    ("Paycheck", "Income", "briefcase", INCOME, ["INCOME", "INCOME_WAGES", "INCOME_SALARY"]),
    ("Interest", "Income", "percent", INCOME, ["INCOME_INTEREST_EARNED", "INCOME_DIVIDENDS"]),
    ("Other income", "Income", "circle-plus", INCOME, ["INCOME_OTHER_INCOME", "INCOME_TAX_REFUND"]),
    ("Rent", "Home", "house", EXPENSE, ["RENT_AND_UTILITIES_RENT"]),
    ("Mortgage", "Home", "house", EXPENSE, ["LOAN_PAYMENTS_MORTGAGE_PAYMENT"]),
    ("Utilities", "Home", "plug", EXPENSE, ["RENT_AND_UTILITIES"]),
    ("Home", "Home", "sofa", EXPENSE, ["HOME_IMPROVEMENT"]),
    ("Groceries", "Food", "shopping-basket", EXPENSE, ["FOOD_AND_DRINK_GROCERIES"]),
    ("Dining", "Food", "utensils", EXPENSE, ["FOOD_AND_DRINK"]),
    ("Coffee", "Food", "coffee", EXPENSE, ["FOOD_AND_DRINK_COFFEE"]),
    ("Transport", "Getting around", "train-front", EXPENSE, ["TRANSPORTATION"]),
    ("Gas", "Getting around", "fuel", EXPENSE, ["TRANSPORTATION_GAS"]),
    ("Travel", "Getting around", "plane", EXPENSE, ["TRAVEL"]),
    ("Shopping", "Lifestyle", "shopping-bag", EXPENSE, ["GENERAL_MERCHANDISE"]),
    ("Entertainment", "Lifestyle", "ticket", EXPENSE, ["ENTERTAINMENT"]),
    ("Subscriptions", "Lifestyle", "repeat", EXPENSE, ["ENTERTAINMENT_TV_AND_MOVIES"]),
    ("Personal care", "Lifestyle", "sparkles", EXPENSE, ["PERSONAL_CARE"]),
    ("Health", "Lifestyle", "heart-pulse", EXPENSE, ["MEDICAL"]),
    ("Services", "Other", "wrench", EXPENSE, ["GENERAL_SERVICES"]),
    ("Taxes and donations", "Other", "landmark", EXPENSE, ["GOVERNMENT_AND_NON_PROFIT"]),
    ("Fees", "Other", "receipt", EXPENSE, ["BANK_FEES"]),
    ("Loan payment", "Other", "hand-coins", EXPENSE, ["LOAN_PAYMENTS"]),
    (
        "Transfer",
        "Transfers",
        "arrow-left-right",
        TRANSFER,
        # Borrowed money arriving in an account is not income.
        ["TRANSFER_IN", "TRANSFER_OUT", "LOAN_DISBURSEMENTS"],
    ),
    (
        "Credit card payment",
        "Transfers",
        "credit-card",
        TRANSFER,
        ["LOAN_PAYMENTS_CREDIT_CARD_PAYMENT"],
    ),
]


def seed_categories(db: Session) -> dict[str, Category]:
    """Add the default categories to an empty database. Later calls change nothing."""
    existing = db.scalars(select(Category)).all()
    if existing:
        return {category.name: category for category in existing}
    created = {}
    for name, group, icon, kind, plaid_categories in DEFAULTS:
        category = Category(name=name, group=group, icon=icon, kind=kind)
        db.add(category)
        db.flush()
        db.add_all(
            PlaidCategoryMap(plaid_category=key, category_id=category.id)
            for key in plaid_categories
        )
        created[name] = category
    db.flush()
    return created
