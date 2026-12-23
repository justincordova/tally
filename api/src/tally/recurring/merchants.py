"""Decide which charges come from the same merchant."""

import re
from collections.abc import Sequence
from difflib import SequenceMatcher

from tally.recurring.types import Charge

SIMILARITY = 0.85

PROCESSOR_PREFIX = re.compile(r"^(?:sq|tst|sp|pp|paypal)\s*\*\s*")
MONTH_AND_DAY = re.compile(
    r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}\b"
)
APOSTROPHES = re.compile(r"['’]")  # noqa: RUF001
PUNCTUATION = re.compile(r"[\W_]+")
NOISE_WORDS = frozenset(
    {"www", "com", "inc", "llc", "ltd", "co", "us", "usa", "pos", "debit", "recurring", "autopay"}
)


def normalize_merchant(name: str) -> str:
    """Reduce "SQ *Joe's Gym #0123 12/05" to "joes gym"."""
    text = PROCESSOR_PREFIX.sub("", name.casefold().strip())
    text = MONTH_AND_DAY.sub(" ", text)
    text = PUNCTUATION.sub(" ", APOSTROPHES.sub("", text)).strip()
    # Store numbers, dates, and reference codes all contain digits.
    words = [
        word
        for word in text.split()
        if word not in NOISE_WORDS and not any(letter.isdigit() for letter in word)
    ]
    return " ".join(words) or text or name.casefold().strip()


def similarity(first: str, second: str) -> float:
    """Compare two names from 0 to 1. Requiring the same first letter skips most of the work."""
    if first[:1] != second[:1]:
        return 0
    # difflib can score (a, b) and (b, a) differently, so always compare in one order.
    first, second = sorted((first, second))
    matcher = SequenceMatcher(None, first, second, autojunk=False)
    if matcher.real_quick_ratio() < SIMILARITY or matcher.quick_ratio() < SIMILARITY:
        return 0
    return matcher.ratio()


def group_by_merchant(charges: Sequence[Charge]) -> dict[str, list[Charge]]:
    """Group charges under the oldest spelling of each merchant's name.

    Sorting first makes the result independent of input order. The oldest spelling is used because
    new charges cannot change it, and it identifies the series in the database.
    """
    groups: dict[str, list[Charge]] = {}
    group_of: dict[str, str] = {}
    keyed = [(charge.date, normalize_merchant(charge.merchant), charge) for charge in charges]
    for _, name, charge in sorted(keyed, key=lambda row: (row[0], row[1], row[2].id)):
        if name not in group_of:
            closest = max(groups, key=lambda key: similarity(name, key), default=name)
            group_of[name] = closest if similarity(name, closest) >= SIMILARITY else name
        groups.setdefault(group_of[name], []).append(charge)
    return groups
