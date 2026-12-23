"""Deterministic demo data: the same seed always creates the same 14 months."""

import random
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from decimal import Decimal
from zoneinfo import ZoneInfo

from sqlalchemy.orm import Session

from tally.clock import DEMO_TODAY, add_months, month_start
from tally.models import (
    Account,
    BalanceSnapshot,
    Budget,
    Category,
    CategoryRule,
    Transaction,
    TransactionSplit,
)
from tally.models.enums import AccountType, RuleField, RuleMatch, TransactionSource
from tally.services.categorize import categorize
from tally.services.default_categories import DEFAULTS, seed_categories

SEED = 20261223
MONTHS = 14
UNREVIEWED_DAYS = 4
PENDING_DAYS = 1
CENT = Decimal("0.01")
PLAID_CATEGORIES = {name: plaid[0] for name, _, _, _, plaid in DEFAULTS}


@dataclass(frozen=True, slots=True)
class Bill:
    merchant: str
    description: str
    category: str
    day: int
    amount: str
    account: str = "card"
    new_amount: str | None = None
    changed_on: date | None = None


@dataclass(frozen=True, slots=True)
class Habit:
    merchants: tuple[str, ...]
    category: str
    weekday_chance: float
    weekend_chance: float
    low: int
    high: int


BILLS = (
    Bill("Maple Street Apartments", "MAPLE STREET APTS RENT", "Rent", 1, "1450.00", "checking"),
    Bill("City Power & Light", "CITY POWER LIGHT AUTOPAY", "Utilities", 12, "84.20", "checking"),
    Bill("Northline Internet", "NORTHLINE INTERNET", "Internet and phone", 18, "60.00"),
    Bill("Pocket Mobile", "POCKET MOBILE WIRELESS", "Internet and phone", 27, "35.00"),
    Bill(
        "Reelhouse",
        "REELHOUSE STREAMING",
        "Subscriptions",
        9,
        "15.49",
        new_amount="17.99",
        changed_on=date(2026, 12, 1),
    ),
    Bill("Tunewave", "TUNEWAVE PREMIUM", "Subscriptions", 21, "11.99"),
    Bill("Beacon Auto Insurance", "BEACON AUTO INS PREMIUM", "Insurance", 7, "96.00"),
    Bill("Granite Gym", "GRANITE GYM MEMBERSHIP", "Gym and fitness", 5, "39.00"),
    Bill(
        "Harbor Student Loans", "HARBOR STUDENT LN PMT", "Student loans", 28, "210.00", "checking"
    ),
)

HABITS = (
    Habit(("Fernwood Market", "Oak & Rye Grocers"), "Groceries", 0.2, 0.55, 18, 96),
    Habit(("Blue Door Coffee", "Second Cup Kiosk"), "Coffee", 0.42, 0.25, 4, 9),
    Habit(("Lucky Noodle", "Taqueria Sol", "Juniper Kitchen"), "Dining", 0.24, 0.6, 13, 62),
    Habit(("Metro Transit",), "Transport", 0.5, 0.15, 3, 6),
    Habit(("Pine Hardware", "Lantern Books", "Everyday Goods"), "Shopping", 0.08, 0.22, 12, 90),
    Habit(("Starlight Cinema", "The Velvet Room"), "Entertainment", 0.02, 0.18, 14, 45),
    Habit(("Sunny Side Fuel",), "Gas", 0.08, 0.2, 24, 46),
    Habit(("Threadwell",), "Clothing", 0.01, 0.08, 18, 85),
    Habit(("Corner Pharmacy",), "Health", 0.04, 0.05, 8, 34),
)

BUDGETS = {
    "Rent": "1500",
    "Utilities": "95",
    "Internet and phone": "95",
    "Groceries": "480",
    "Dining": "360",
    "Coffee": "80",
    "Transport": "70",
    "Gas": "140",
    "Car maintenance": "60",
    "Insurance": "120",
    "Shopping": "200",
    "Entertainment": "90",
    "Subscriptions": "45",
    "Health": "45",
    "Gym and fitness": "45",
    "Student loans": "210",
}
ROLLOVER = ("Groceries", "Shopping", "Car maintenance")


def days(start: date, end: date) -> Iterator[date]:
    while start <= end:
        yield start
        start += timedelta(days=1)


class DemoBuilder:
    def __init__(self, db: Session, today: date) -> None:
        self.db = db
        self.today = today
        self.start = add_months(month_start(today), -(MONTHS - 1))
        self.random = random.Random(SEED)  # noqa: S311 - repeatable, not secret
        self.categories = seed_categories(db)
        self.transactions: list[Transaction] = []

    def account(self, name: str, mask: str, kind: AccountType, balance: str) -> Account:
        account = Account(name=name, mask=mask, type=kind, current_balance=Decimal(balance))
        self.db.add(account)
        self.db.flush()
        return account

    def amount(self, low: int, high: int) -> Decimal:
        return Decimal(self.random.randint(low * 100, high * 100)) * CENT

    def add(
        self,
        account: Account,
        day: date,
        amount: Decimal,
        merchant: str,
        category: str | None,
        description: str | None = None,
    ) -> Transaction | None:
        if day > self.today:
            return None
        pending = (self.today - day).days < PENDING_DAYS and account.type == AccountType.CREDIT
        reviewed = (self.today - day).days >= UNREVIEWED_DAYS
        noon = datetime.combine(day, time(12), ZoneInfo("UTC"))
        transaction = Transaction(
            account_id=account.id,
            source=TransactionSource.DEMO,
            posted_date=day,
            effective_date=day,
            amount=amount,
            merchant=merchant,
            description=description or merchant.upper(),
            pending=pending,
            plaid_category=PLAID_CATEGORIES[category] if category else None,
            reviewed_at=noon if reviewed else None,
        )
        self.transactions.append(transaction)
        return transaction

    def build(self) -> None:
        checking = self.account("Everyday Checking", "4821", AccountType.DEPOSITORY, "7286.17")
        savings = self.account("Rainy Day Savings", "7730", AccountType.DEPOSITORY, "12850.00")
        card = self.account("Harbor Rewards Card", "1093", AccountType.CREDIT, "0")
        loan = self.account("Student Loan", "5512", AccountType.LOAN, "9640.00")
        accounts = {"checking": checking, "card": card}

        for index in range(MONTHS):
            month = add_months(self.start, index)
            self.add_income(checking, month)
            self.add_bills(accounts, month)
            self.add_transfers(checking, savings, loan, month)
        self.add_habits(card)
        self.add_one_offs(card, checking)
        self.add_card_payments(checking, card)
        self.db.add_all(self.transactions)
        self.db.flush()
        self.add_rule_and_split()
        self.add_budgets()
        self.add_balances(checking, savings, card, loan)

    def add_income(self, checking: Account, month: date) -> None:
        for day in (15, 28):
            self.add(
                checking,
                month.replace(day=day),
                Decimal("2140.00"),
                "Brightwell Studio",
                "Paycheck",
                "BRIGHTWELL STUDIO PAYROLL",
            )

    def add_bills(self, accounts: dict[str, Account], month: date) -> None:
        for bill in BILLS:
            day = month.replace(day=bill.day)
            amount = Decimal(bill.amount)
            if bill.new_amount and bill.changed_on and day >= bill.changed_on:
                amount = Decimal(bill.new_amount)
            if bill.merchant == "City Power & Light":
                amount += self.amount(0, 14) - 7
            self.add(
                accounts[bill.account],
                day,
                -amount,
                bill.merchant,
                bill.category,
                bill.description,
            )

    def add_transfers(
        self, checking: Account, savings: Account, loan: Account, month: date
    ) -> None:
        saved = Decimal("450.00")
        self.add(checking, month.replace(day=16), -saved, "Transfer to savings", "Transfer")
        self.add(savings, month.replace(day=16), saved, "Transfer from checking", "Transfer")
        self.add(loan, month.replace(day=28), Decimal("210.00"), "Payment received", None)

    def add_card_payments(self, checking: Account, card: Account) -> None:
        """Pay each month's card spending in full on the 20th of the next month."""
        spent: dict[date, Decimal] = {}
        for row in self.transactions:
            if row.account_id == card.id:
                month = month_start(row.effective_date)
                spent[month] = spent.get(month, Decimal(0)) - row.amount
        current = month_start(self.today)
        card.current_balance = spent.pop(current)
        for month, total in sorted(spent.items()):
            day = add_months(month, 1).replace(day=20)
            self.add(checking, day, -total, "Harbor Card payment", CARD_PAYMENT)
            self.add(card, day, total, "Payment received", CARD_PAYMENT)

    def add_habits(self, card: Account) -> None:
        for day in days(self.start, self.today):
            for habit in HABITS:
                chance = habit.weekend_chance if day.weekday() >= 5 else habit.weekday_chance
                if self.random.random() < chance:
                    self.add(
                        card,
                        day,
                        -self.amount(habit.low, habit.high),
                        self.random.choice(habit.merchants),
                        habit.category,
                    )

    def add_one_offs(self, card: Account, checking: Account) -> None:
        for day, amount, merchant, category in (
            (date(2026, 3, 14), "-318.40", "Quarter Turn Garage", "Car maintenance"),
            (date(2026, 8, 22), "-64.95", "Quarter Turn Garage", "Car maintenance"),
            (date(2026, 12, 8), "-88.20", "Quarter Turn Garage", "Car maintenance"),
            (date(2026, 7, 10), "-486.40", "Skylark Air", "Travel"),
            (date(2026, 7, 18), "-612.75", "Cedar Point Inn", "Travel"),
            (date(2026, 11, 27), "-148.00", "Everyday Goods", "Shopping"),
            (date(2026, 12, 3), "48.00", "Everyday Goods", "Shopping"),
            (date(2026, 12, 14), "-126.30", "Pine Hardware", "Shopping"),
            (date(2026, 12, 22), "-42.00", "KIOSK 0082", None),
            (date(2026, 12, 23), "-5.75", "Blue Door Coffee", "Coffee"),
        ):
            self.add(card, day, Decimal(amount), merchant, category)
        for year in (2025, 2026):
            day = date(year, 11, 19)
            self.add(card, day, Decimal("-99.00"), "Cloudkeep Storage", "Subscriptions")
        self.add(checking, date(2026, 12, 21), Decimal("60.00"), "Sam R.", None, "PEER PAYMENT SAM")

    def add_rule_and_split(self) -> None:
        rule = CategoryRule(
            position=1,
            field=RuleField.MERCHANT,
            match=RuleMatch.CONTAINS,
            value="Lantern Books",
            category_id=self.categories["Entertainment"].id,
        )
        self.db.add(rule)
        self.db.flush()
        categorize(self.db, self.transactions)
        split = next(t for t in self.transactions if t.amount == Decimal("-126.30"))
        split.splits = [
            TransactionSplit(category_id=self.id("Shopping"), amount=Decimal("-86.30")),
            TransactionSplit(
                category_id=self.id("Home repairs"), amount=Decimal("-40.00"), note="Paint"
            ),
        ]
        split.notes = "Shelf brackets and paint"

    def id(self, name: str) -> int:
        category: Category = self.categories[name]
        return category.id

    def add_budgets(self) -> None:
        for name, amount in BUDGETS.items():
            self.db.add(Budget(category_id=self.id(name), month=self.start, amount=Decimal(amount)))
        for name in ROLLOVER:
            self.categories[name].rollover_from = date(2026, 10, 1)

    def add_balances(self, *accounts: Account) -> None:
        """Walk balances back from the opening figures so they agree with the transactions."""
        for account in accounts:
            rows = [t for t in self.transactions if t.account_id == account.id]
            direction = -1 if account.type in (AccountType.CREDIT, AccountType.LOAN) else 1
            balance = account.current_balance or Decimal(0)
            changes: dict[date, Decimal] = {}
            for row in rows:
                changes[row.effective_date] = changes.get(row.effective_date, Decimal(0)) + (
                    row.amount * direction
                )
            for day in reversed(list(days(self.start, self.today))):
                self.db.add(BalanceSnapshot(account_id=account.id, date=day, balance=balance))
                balance -= changes.get(day, Decimal(0))


CARD_PAYMENT = "Credit card payment"


def generate_demo(db: Session, today: date = DEMO_TODAY) -> None:
    """Fill an empty database with demo data. The caller commits."""
    DemoBuilder(db, today).build()
    db.flush()
