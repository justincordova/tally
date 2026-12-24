"""Decide which charges come from the same merchant."""

import re
from collections import defaultdict
from collections.abc import Sequence
from difflib import SequenceMatcher
from functools import lru_cache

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


@lru_cache(maxsize=20_000)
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


@lru_cache(maxsize=100_000)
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


def could_match(first: str, second: str) -> bool:
    """Rule out most pairs from their lengths and letters, before the slow comparison."""
    needed = SIMILARITY * (len(first) + len(second)) / 2
    shorter, longer = sorted((first, second), key=len)
    # Every letter that is missing from the other name is one that can't match.
    return len(shorter) >= needed and len(longer) - len(set(longer) - set(shorter)) >= needed


def closest_name(name: str, names: Sequence[str]) -> str | None:
    """The most similar of `names`, if one is similar enough. The first wins a tie."""
    scores = [(similarity(name, other), other) for other in names if could_match(name, other)]
    score, closest = max(scores, key=lambda row: row[0], default=(0, None))
    return closest if score >= SIMILARITY else None


def group_by_merchant(charges: Sequence[Charge]) -> dict[str, list[Charge]]:
    """Group charges under the oldest spelling of each merchant's name.

    Sorting first makes the result independent of input order. The oldest spelling is used because
    new charges cannot change it, and it identifies the series in the database.
    """
    groups: dict[str, list[Charge]] = {}
    group_of: dict[str, str] = {}
    # Similar names always share their first letter.
    by_letter: dict[str, list[str]] = defaultdict(list)
    keyed = [(charge.date, normalize_merchant(charge.merchant), charge) for charge in charges]
    for _, name, charge in sorted(keyed, key=lambda row: (row[0], row[1], row[2].id)):
        if name not in group_of:
            closest = closest_name(name, by_letter[name[:1]])
            if closest is None:
                by_letter[name[:1]].append(name)
            group_of[name] = closest or name
        groups.setdefault(group_of[name], []).append(charge)
    return groups
