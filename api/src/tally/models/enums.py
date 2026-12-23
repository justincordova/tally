from enum import StrEnum


class AccountType(StrEnum):
    DEPOSITORY = "depository"
    CREDIT = "credit"
    LOAN = "loan"
    INVESTMENT = "investment"
    OTHER = "other"


LIABILITY_TYPES = frozenset({AccountType.CREDIT, AccountType.LOAN})


class CategoryKind(StrEnum):
    EXPENSE = "expense"
    INCOME = "income"
    TRANSFER = "transfer"


class ItemStatus(StrEnum):
    ACTIVE = "active"
    LOGIN_REQUIRED = "login_required"
    ERROR = "error"
    REMOVED = "removed"


class TransactionSource(StrEnum):
    PLAID = "plaid"
    CSV = "csv"
    DEMO = "demo"


class RuleField(StrEnum):
    MERCHANT = "merchant"
    DESCRIPTION = "description"


class RuleMatch(StrEnum):
    CONTAINS = "contains"
    EQUALS = "equals"
    STARTS_WITH = "starts_with"


class Cadence(StrEnum):
    WEEKLY = "weekly"
    MONTHLY = "monthly"
    YEARLY = "yearly"


class SeriesStatus(StrEnum):
    ACTIVE = "active"
    ENDED = "ended"


class RunKind(StrEnum):
    PLAID = "plaid"
    CSV = "csv"
    BACKUP = "backup"


class RunStatus(StrEnum):
    RUNNING = "running"
    SUCCEEDED = "succeeded"
    FAILED = "failed"


class AssistantModel(StrEnum):
    SONNET = "claude-sonnet-5-6"
    OPUS = "claude-opus-5-6"
    HAIKU = "claude-haiku-5-5"
