from sqlalchemy import select
from sqlalchemy.orm import Session

from tally.models import Category, PlaidCategoryMap
from tally.models.enums import CategoryKind

EXPENSE, INCOME, TRANSFER = CategoryKind.EXPENSE, CategoryKind.INCOME, CategoryKind.TRANSFER

# name, group, icon, kind, Plaid categories. A Plaid primary category is the fallback for any
# detailed category that is not listed.
DEFAULTS: list[tuple[str, str, str, CategoryKind, list[str]]] = [
    (
        "Paycheck",
        "Income",
        "briefcase",
        INCOME,
        ["INCOME_SALARY", "INCOME_WAGES", "INCOME_MILITARY"],
    ),
    ("Side income", "Income", "laptop", INCOME, ["INCOME_CONTRACTOR", "INCOME_GIG_ECONOMY"]),
    ("Interest", "Income", "percent", INCOME, ["INCOME_INTEREST_EARNED", "INCOME_DIVIDENDS"]),
    ("Other income", "Income", "circle-plus", INCOME, ["INCOME"]),
    ("Rent", "Home", "house", EXPENSE, ["RENT_AND_UTILITIES_RENT"]),
    ("Mortgage", "Home", "house", EXPENSE, ["LOAN_PAYMENTS_MORTGAGE_PAYMENT"]),
    ("Utilities", "Home", "plug", EXPENSE, ["RENT_AND_UTILITIES"]),
    (
        "Internet and phone",
        "Home",
        "wifi",
        EXPENSE,
        ["RENT_AND_UTILITIES_INTERNET_AND_CABLE", "RENT_AND_UTILITIES_TELEPHONE"],
    ),
    ("Home", "Home", "sofa", EXPENSE, ["HOME_IMPROVEMENT"]),
    (
        "Home repairs",
        "Home",
        "hammer",
        EXPENSE,
        ["HOME_IMPROVEMENT_HARDWARE", "HOME_IMPROVEMENT_REPAIR_AND_MAINTENANCE"],
    ),
    ("Groceries", "Food", "shopping-basket", EXPENSE, ["FOOD_AND_DRINK_GROCERIES"]),
    ("Dining", "Food", "utensils", EXPENSE, ["FOOD_AND_DRINK"]),
    ("Coffee", "Food", "coffee", EXPENSE, ["FOOD_AND_DRINK_COFFEE"]),
    ("Car payment", "Car and transport", "car", EXPENSE, ["LOAN_PAYMENTS_CAR_PAYMENT"]),
    ("Gas", "Car and transport", "fuel", EXPENSE, ["TRANSPORTATION_GAS"]),
    ("Car maintenance", "Car and transport", "toolbox", EXPENSE, ["GENERAL_SERVICES_AUTOMOTIVE"]),
    (
        "Parking and tolls",
        "Car and transport",
        "parking",
        EXPENSE,
        ["TRANSPORTATION_PARKING", "TRANSPORTATION_TOLLS"],
    ),
    (
        "Taxis and rideshare",
        "Car and transport",
        "taxi",
        EXPENSE,
        ["TRANSPORTATION_TAXIS_AND_RIDE_SHARES"],
    ),
    ("Transport", "Car and transport", "train-front", EXPENSE, ["TRANSPORTATION"]),
    ("Health", "Health", "heart-pulse", EXPENSE, ["MEDICAL"]),
    (
        "Gym and fitness",
        "Health",
        "dumbbell",
        EXPENSE,
        ["PERSONAL_CARE_GYMS_AND_FITNESS_CENTERS"],
    ),
    ("Personal care", "Health", "sparkles", EXPENSE, ["PERSONAL_CARE"]),
    ("Kids", "Family", "baby", EXPENSE, ["GENERAL_SERVICES_CHILDCARE"]),
    (
        "Pets",
        "Family",
        "paw-print",
        EXPENSE,
        ["GENERAL_MERCHANDISE_PET_SUPPLIES", "MEDICAL_VETERINARY_SERVICES"],
    ),
    ("Education", "Family", "graduation-cap", EXPENSE, ["GENERAL_SERVICES_EDUCATION"]),
    ("Shopping", "Lifestyle", "shopping-bag", EXPENSE, ["GENERAL_MERCHANDISE"]),
    (
        "Clothing",
        "Lifestyle",
        "shirt",
        EXPENSE,
        ["GENERAL_MERCHANDISE_CLOTHING_AND_ACCESSORIES"],
    ),
    ("Electronics", "Lifestyle", "laptop", EXPENSE, ["GENERAL_MERCHANDISE_ELECTRONICS"]),
    ("Entertainment", "Lifestyle", "ticket", EXPENSE, ["ENTERTAINMENT"]),
    (
        "Subscriptions",
        "Lifestyle",
        "repeat",
        EXPENSE,
        ["ENTERTAINMENT_TV_AND_MOVIES", "ENTERTAINMENT_MUSIC_AND_AUDIO"],
    ),
    (
        "Sports and hobbies",
        "Lifestyle",
        "bicycle",
        EXPENSE,
        ["GENERAL_MERCHANDISE_SPORTING_GOODS", "ENTERTAINMENT_VIDEO_GAMES"],
    ),
    ("Travel", "Lifestyle", "plane", EXPENSE, ["TRAVEL"]),
    ("Gifts", "Giving", "gift", EXPENSE, ["GENERAL_MERCHANDISE_GIFTS_AND_NOVELTIES"]),
    ("Donations", "Giving", "hand-heart", EXPENSE, ["GOVERNMENT_AND_NON_PROFIT_DONATIONS"]),
    ("Insurance", "Money", "umbrella", EXPENSE, ["GENERAL_SERVICES_INSURANCE"]),
    ("Student loans", "Money", "graduation-cap", EXPENSE, ["LOAN_PAYMENTS_STUDENT_LOAN_PAYMENT"]),
    ("Loan payment", "Money", "hand-coins", EXPENSE, ["LOAN_PAYMENTS"]),
    ("Taxes", "Money", "landmark", EXPENSE, ["GOVERNMENT_AND_NON_PROFIT"]),
    ("Fees", "Money", "receipt", EXPENSE, ["BANK_FEES"]),
    ("Cash", "Money", "banknote", EXPENSE, ["TRANSFER_OUT_WITHDRAWAL"]),
    ("Services", "Other", "wrench", EXPENSE, ["GENERAL_SERVICES"]),
    (
        "Transfer",
        "Transfers",
        "arrow-left-right",
        TRANSFER,
        # Payment apps, wires, and deposits are left out: they can be rent or a gift, so the user
        # decides. Borrowed money arriving in an account is not income.
        [
            "TRANSFER_IN_ACCOUNT_TRANSFER",
            "TRANSFER_IN_SAVINGS",
            "TRANSFER_IN_INVESTMENT_AND_RETIREMENT_FUNDS",
            "TRANSFER_IN_CASH_ADVANCES_AND_LOANS",
            "TRANSFER_OUT_ACCOUNT_TRANSFER",
            "TRANSFER_OUT_SAVINGS",
            "TRANSFER_OUT_INVESTMENT_AND_RETIREMENT_FUNDS",
            "TRANSFER_OUT_CRYPTO",
            "LOAN_DISBURSEMENTS",
        ],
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
    """Give a new user the default categories. Later calls change nothing."""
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
