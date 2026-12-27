"""Find repeating charges in four steps.

1. Group charges by merchant (merchants.py).
2. Check the days between charges against each cadence.
3. Check the amounts: either a steady price that may change now and then, or a bill that varies
   but arrives on schedule.
4. Predict the next date and score the confidence.
"""

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from itertools import pairwise
from statistics import mean, median_low

from tally.models.enums import Cadence
from tally.recurring.merchants import group_by_merchant
from tally.recurring.schedule import next_charge_date, on_day
from tally.recurring.types import Charge, DetectedSeries, PriceChange


@dataclass(frozen=True, slots=True)
class CadenceRule:
    cadence: Cadence
    days: float
    tolerance: float  # Covers weekends, holidays, and months of different lengths.
    min_charges: int
    grace_days: int


RULES = (
    CadenceRule(Cadence.WEEKLY, days=7, tolerance=2, min_charges=4, grace_days=5),
    CadenceRule(Cadence.BIWEEKLY, days=14, tolerance=3, min_charges=4, grace_days=7),
    CadenceRule(Cadence.MONTHLY, days=30.44, tolerance=5, min_charges=3, grace_days=10),
    CadenceRule(Cadence.QUARTERLY, days=91.31, tolerance=7, min_charges=3, grace_days=15),
    CadenceRule(Cadence.HALF_YEARLY, days=182.62, tolerance=8, min_charges=3, grace_days=20),
    CadenceRule(Cadence.YEARLY, days=365.25, tolerance=10, min_charges=2, grace_days=30),
)
MONTHLY_RULE = next(rule for rule in RULES if rule.cadence is Cadence.MONTHLY)
# These need so few charges that a single short gap between them means something else.
LONG_CADENCES = frozenset({Cadence.QUARTERLY, Cadence.HALF_YEARLY, Cadence.YEARLY})

# Two amounts are the same price if they differ by no more than the larger of these.
PRICE_TOLERANCE_RATE = Decimal("0.02")
PRICE_TOLERANCE_MIN = Decimal("0.25")
MIN_CHARGES_BEFORE_CHANGE = 2

# A bill may move to an earlier day now and then. More short gaps than this mean shopping.
MAX_SHORT_GAPS = 1

# Utility bills vary, so they need more charges and tighter timing to count.
VARIABLE_CADENCES = frozenset({Cadence.MONTHLY, Cadence.QUARTERLY})
VARIABLE_MIN_CHARGES = 5
VARIABLE_TIMING_TOLERANCE = 3
VARIABLE_AMOUNT_RATE = Decimal("0.6")
VARIABLE_RECENT_CHARGES = 3

# A subscription hidden among other purchases from the same merchant needs extra evidence.
SAME_PRICE_MIN_CHARGES = 4
# Its price can change by this much and still be the same subscription.
MAX_PRICE_CHANGE = Decimal("0.25")


@dataclass(frozen=True, slots=True)
class Match:
    rule: CadenceRule
    charges: list[Charge]
    expected_amount: Decimal
    price_changes: tuple[PriceChange, ...]
    steady: bool


def detect_recurring(charges: Sequence[Charge], today: date) -> list[DetectedSeries]:
    """Find charges that repeat on any cadence in RULES. Pure: no database and no clock."""
    money_out = [charge for charge in charges if charge.amount < 0]
    found = [
        build_series(key, match, today)
        for key, group in group_by_merchant(money_out).items()
        for match in find_matches(group)
    ]
    return sorted(found, key=lambda series: (series.merchant_key, series.cadence))


def find_matches(charges: list[Charge]) -> list[Match]:
    """Try all of a merchant's charges together, then only those that share an exact price."""
    whole = [m for rule in RULES if (m := match_cadence(charges, rule, rule.min_charges))]
    best = max(whole, key=last_charge_date, default=None)
    if best and best.charges[-1] is charges[-1]:
        return [best]

    by_price: dict[Decimal, list[Charge]] = defaultdict(list)
    for charge in charges:
        by_price[charge.amount].append(charge)
    rules: tuple[CadenceRule, ...] = RULES
    if arrives_monthly(charges):
        # A monthly bill that varies can repeat an amount every third month.
        rules = tuple(
            rule for rule in RULES if rule.cadence not in (Cadence.QUARTERLY, Cadence.HALF_YEARLY)
        )
    found = [
        match
        for rule in rules
        for same_price in by_price.values()
        if (match := match_cadence(same_price, rule, SAME_PRICE_MIN_CHARGES))
    ]
    matches = []
    for rule in rules:
        candidates = [
            follow_price_changes(match, charges, found) for match in found if match.rule is rule
        ]
        if candidates:
            # Merchant and cadence identify a series, so keep only the most current one.
            matches.append(max(candidates, key=lambda m: (m.charges[-1].date, len(m.charges))))
    if best is None:
        return matches
    # An old pattern must not hide one that is still running.
    return [m for m in matches if last_charge_date(m) > last_charge_date(best)] or [best]


def arrives_monthly(charges: list[Charge]) -> bool:
    runs = split_into_runs(drop_repeats(charges), MONTHLY_RULE)
    return any(len(run) >= MONTHLY_RULE.min_charges for run in runs)


def follow_price_changes(match: Match, charges: list[Charge], found: list[Match]) -> Match:
    """Add later charges that arrive when the next one is due, at a similar price.

    Charges of another subscription that was already running are left alone. A price seen once and
    then replaced was some other purchase, so the series stops before it.
    """
    last = last_charge_date(match)
    taken = {
        charge.id for other in found if other.charges[0].date <= last for charge in other.charges
    }
    later = [charge for charge in charges if charge.date > last and charge.id not in taken]
    run = list(match.charges)
    while following := next_similar_charge(run, later, match.rule):
        run.append(following)
    for level in price_levels(run)[:-1]:
        if len(level) < MIN_CHARGES_BEFORE_CHANGE:
            run = run[: run.index(level[0])]
            break
    return match_steady_price(run, match.rule) or match


def next_similar_charge(run: list[Charge], later: list[Charge], rule: CadenceRule) -> Charge | None:
    """The charge closest to the next due date, preferring one that keeps the current price."""
    due = next_charge_date([charge.date for charge in run], rule.cadence)
    price = run[-1].amount
    similar = [
        charge
        for charge in later
        if charge.date > run[-1].date
        and abs((charge.date - due).days) <= rule.tolerance
        and abs(charge.amount - price) <= abs(price) * MAX_PRICE_CHANGE
    ]
    return min(
        similar,
        key=lambda charge: (not same_price(charge.amount, price), abs((charge.date - due).days)),
        default=None,
    )


def last_charge_date(match: Match) -> date:
    return match.charges[-1].date


def match_cadence(charges: list[Charge], rule: CadenceRule, min_charges: int) -> Match | None:
    """Return the newest stretch of charges that fits this cadence."""
    for run in reversed(split_into_runs(drop_repeats(charges), rule)):
        if len(run) >= min_charges:
            match = match_steady_price(run, rule) or match_variable_bill(run, rule)
            if match:
                return match
    return None


def drop_repeats(charges: list[Charge]) -> list[Charge]:
    """Leave out a charge for the same amount within a day of the last one: a double charge."""
    kept = charges[:1]
    for charge in charges[1:]:
        if charge.amount != kept[-1].amount or (charge.date - kept[-1].date).days > 1:
            kept.append(charge)
    return kept


def split_into_runs(charges: list[Charge], rule: CadenceRule) -> list[list[Charge]]:
    """Split sorted charges wherever the cadence pauses. Each run may miss one charge.

    Repeated short gaps rule the cadence out. That is what rejects frequent shopping. For
    quarterly charges and longer, a single short gap is enough.
    """
    runs = [[charges[0]]]
    missed_one = False
    short_gaps = 0
    was_early = False
    allowed = 0 if rule.cadence in LONG_CADENCES else MAX_SHORT_GAPS
    for index, (previous, charge) in enumerate(pairwise(charges), start=1):
        gap = (charge.date - previous.date).days
        if gap < rule.days - rule.tolerance:
            short_gaps += 1
            if short_gaps > allowed:
                return []
            if is_paid_early(charges, index, rule):
                runs[-1].append(charge)
                was_early = True
                continue
        on_time = was_early or timing_error(gap, rule) <= rule.tolerance
        was_early = False
        skipped = not on_time and abs(gap - 2 * rule.days) <= rule.tolerance
        if on_time or (skipped and not missed_one):
            runs[-1].append(charge)
            missed_one = missed_one or skipped
        else:
            runs.append([charge])
            missed_one = False
    return runs


def is_paid_early(charges: list[Charge], index: int, rule: CadenceRule) -> bool:
    """Whether this charge is the next period's payment, made ahead of time.

    If later charges exist, the one after it must be back on the usual schedule. Otherwise the
    billing day has moved.
    """
    previous, charge = charges[index - 1], charges[index]
    if (charge.date - previous.date).days < rule.days / 2:
        return False
    if not same_price(charge.amount, previous.amount):
        return False
    if index + 1 == len(charges):
        return True
    two_periods = (charges[index + 1].date - previous.date).days
    return abs(two_periods - 2 * rule.days) <= rule.tolerance


def timing_error(gap: int, rule: CadenceRule) -> float:
    return abs(gap - rule.days)


def timing_errors(charges: list[Charge], rule: CadenceRule) -> list[float]:
    """How many days each gap is off, counting a missed charge as two periods."""
    gaps = [(later.date - earlier.date).days for earlier, later in pairwise(charges)]
    return [min(timing_error(gap, rule), abs(gap - 2 * rule.days)) for gap in gaps]


def match_steady_price(charges: list[Charge], rule: CadenceRule) -> Match | None:
    levels = price_levels(charges)
    if max(len(level) for level in levels) < rule.min_charges:
        return None
    if any(len(level) < MIN_CHARGES_BEFORE_CHANGE for level in levels[:-1]):
        return None
    changes = tuple(
        PriceChange(
            date=new[0].date, old_amount=typical_amount(old), new_amount=typical_amount(new)
        )
        for old, new in pairwise(levels)
    )
    return Match(rule, charges, typical_amount(levels[-1]), changes, steady=True)


def match_variable_bill(charges: list[Charge], rule: CadenceRule) -> Match | None:
    if rule.cadence not in VARIABLE_CADENCES or len(charges) < VARIABLE_MIN_CHARGES:
        return None
    if max(timing_errors(charges, rule)) > VARIABLE_TIMING_TOLERANCE:
        return None
    typical = typical_amount(charges)
    allowed = abs(typical) * VARIABLE_AMOUNT_RATE
    if any(abs(charge.amount - typical) > allowed for charge in charges):
        return None
    expected = typical_amount(charges[-VARIABLE_RECENT_CHARGES:])
    return Match(rule, charges, expected, (), steady=False)


def price_levels(charges: list[Charge]) -> list[list[Charge]]:
    """Split charges into consecutive stretches at the same price.

    A single odd charge is ignored when the old price returns right after it.
    """
    levels = [[charges[0]]]
    for charge in charges[1:]:
        if same_price(charge.amount, typical_amount(levels[-1])):
            levels[-1].append(charge)
        elif (
            len(levels) > 1
            and len(levels[-1]) == 1
            and same_price(charge.amount, typical_amount(levels[-2]))
        ):
            levels.pop()
            levels[-1].append(charge)
        else:
            levels.append([charge])
    return levels


def same_price(first: Decimal, second: Decimal) -> bool:
    allowed = max(PRICE_TOLERANCE_MIN, abs(second) * PRICE_TOLERANCE_RATE)
    return abs(first - second) <= allowed


def typical_amount(charges: list[Charge]) -> Decimal:
    """The median, always taken from a real charge."""
    return median_low(charge.amount for charge in charges)


def build_series(key: str, match: Match, today: date) -> DetectedSeries:
    dates = [charge.date for charge in match.charges]
    next_date = next_charge_date(dates, match.rule.cadence)
    return DetectedSeries(
        merchant_key=key,
        merchant=match.charges[-1].merchant,
        cadence=match.rule.cadence,
        expected_amount=match.expected_amount,
        last_date=dates[-1],
        next_date=next_date,
        confidence=confidence(match),
        # An unpaid bill stays at least until its month ends, so it can't quietly disappear.
        active=today
        <= max(next_date + timedelta(days=match.rule.grace_days), on_day(next_date, 31)),
        price_changes=match.price_changes,
        charge_ids=tuple(charge.id for charge in match.charges),
    )


def confidence(match: Match) -> float:
    """Score from 0 to 1: half for enough charges, 0.3 for timing, 0.2 for a steady price."""
    history = min(1.0, len(match.charges) / (2 * match.rule.min_charges))
    timing = max(0.0, 1 - mean(timing_errors(match.charges, match.rule)) / match.rule.tolerance)
    price = 1.0 if match.steady else 0.5
    return round(0.5 * history + 0.3 * timing + 0.2 * price, 2)
