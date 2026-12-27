import random
from datetime import date, timedelta
from decimal import Decimal

import pytest

from tally.clock import add_months
from tally.models.enums import Cadence
from tally.recurring.detect import detect_recurring
from tally.recurring.merchants import group_by_merchant, normalize_merchant
from tally.recurring.schedule import (
    advance,
    due_dates,
    monthly_cost,
    next_charge_date,
    on_day,
)
from tally.recurring.types import Charge, DetectedSeries, PriceChange

TODAY = date(2026, 12, 23)


def charges(merchant: str, *rows: tuple[date, str], first_id: int = 1) -> list[Charge]:
    return [
        Charge(id=first_id + index, merchant=merchant, date=day, amount=Decimal(amount))
        for index, (day, amount) in enumerate(rows)
    ]


def monthly(merchant: str, *amounts: str, day: int = 12) -> list[Charge]:
    """One charge a month, ending in December 2026."""
    first = 13 - len(amounts)
    return charges(
        merchant, *((date(2026, first + i, day), amount) for i, amount in enumerate(amounts))
    )


def only(found: list[DetectedSeries]) -> DetectedSeries:
    assert len(found) == 1
    return found[0]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("SQ *JOE'S GYM #0123 12/05", "joes gym"),
        ("TST* Noodle Box 00412", "noodle box"),
        ("PAYPAL *STREAMLINE", "streamline"),
        ("Streamline.com", "streamline"),
        ("METRO DEC 05 2026", "metro"),
        ("1234", "1234"),
        ("***", "***"),
    ],
)
def test_normalize_merchant_removes_noise(raw: str, expected: str) -> None:
    assert normalize_merchant(raw) == expected


def test_similar_names_share_the_oldest_spelling() -> None:
    old = charges("Planet Fitnes", (date(2026, 1, 5), "-10"))
    new = charges("Planet Fitness #22", (date(2026, 2, 5), "-10"), first_id=2)
    other = charges("Planet Hardware", (date(2026, 2, 6), "-10"), first_id=3)
    groups = group_by_merchant(new + other + old)
    assert {key: len(group) for key, group in groups.items()} == {
        "planet fitnes": 2,
        "planet hardware": 1,
    }


def test_monthly_series_is_described_in_full() -> None:
    series = only(detect_recurring(monthly("Streamline TV", *["-15.49"] * 6), TODAY))
    assert series.merchant_key == "streamline tv"
    assert series.cadence is Cadence.MONTHLY
    assert series.expected_amount == Decimal("-15.49")
    assert series.next_date == date(2027, 1, 12)
    assert series.active
    assert series.price_changes == ()
    assert series.charge_ids == (1, 2, 3, 4, 5, 6)
    assert 0.9 <= series.confidence <= 1


def test_input_order_does_not_change_the_result() -> None:
    rows = [
        *monthly("Streamline TV", *["-15.49"] * 6),
        *[Charge(c.id + 100, "Streamline TVs", c.date, c.amount) for c in monthly("x", "-15.49")],
        *[Charge(c.id + 200, "Gym", c.date, c.amount) for c in monthly("x", *["-30"] * 8)],
    ]
    expected = detect_recurring(rows, TODAY)
    for seed in range(5):
        shuffled = random.Random(seed).sample(rows, len(rows))
        assert detect_recurring(shuffled, TODAY) == expected


def test_no_charges_and_money_in_give_nothing() -> None:
    assert detect_recurring([], TODAY) == []
    assert detect_recurring(monthly("Employer", *["2000"] * 6), TODAY) == []


def test_lasting_price_change_keeps_one_series() -> None:
    rows = monthly("Tunebox", *["-10.99"] * 6, "-12.99", "-12.99")
    series = only(detect_recurring(rows, TODAY))
    assert series.expected_amount == Decimal("-12.99")
    assert series.price_changes == (
        PriceChange(date(2026, 11, 12), Decimal("-10.99"), Decimal("-12.99")),
    )


def test_newest_charge_can_start_a_price_change() -> None:
    series = only(detect_recurring(monthly("Tunebox", *["-10.99"] * 6, "-12.99"), TODAY))
    assert [change.date for change in series.price_changes] == [date(2026, 12, 12)]


def test_one_odd_charge_is_not_a_price_change() -> None:
    rows = monthly("Tunebox", *["-10.99"] * 4, "-25", "-10.99", "-10.99")
    series = only(detect_recurring(rows, TODAY))
    assert series.price_changes == ()
    assert len(series.charge_ids) == 7


def test_varying_bill_needs_punctual_dates() -> None:
    amounts = ["-82", "-118", "-95", "-71", "-134", "-101"]
    assert only(detect_recurring(monthly("Electric", *amounts), TODAY)).price_changes == ()
    days = [date(2026, 7, 2), date(2026, 8, 5), date(2026, 9, 1), date(2026, 10, 6)]
    days += [date(2026, 11, 1), date(2026, 12, 5)]
    irregular = charges("Electric", *zip(days, amounts, strict=True))
    assert detect_recurring(irregular, TODAY) == []


def test_series_ends_after_the_grace_period_and_its_month() -> None:
    rows = monthly("Gym", *["-30"] * 6)
    assert only(detect_recurring(rows, date(2027, 1, 31))).active
    assert not only(detect_recurring(rows, date(2027, 2, 1))).active
    # A bill due at the end of a month still gets its days of grace in the next one.
    late = charges("Rent", *((date(2026, month, 30), "-900") for month in range(7, 12)))
    assert only(detect_recurring(late, date(2027, 1, 9))).active
    assert not only(detect_recurring(late, date(2027, 1, 10))).active


def test_one_missed_month_is_allowed() -> None:
    rows = monthly("Gym", *["-30"] * 7)
    del rows[3]
    assert len(only(detect_recurring(rows, TODAY)).charge_ids) == 6


def test_subscription_is_found_among_other_purchases() -> None:
    subscription = monthly("Orchard", *["-9.99"] * 6)
    purchases = charges(
        "Orchard", (date(2026, 9, 14), "-49"), (date(2026, 10, 2), "-120"), first_id=50
    )
    assert only(detect_recurring(subscription + purchases, TODAY)).charge_ids == (1, 2, 3, 4, 5, 6)


@pytest.mark.parametrize(
    ("dates", "cadence", "expected"),
    [
        ([date(2026, 1, 31), date(2026, 2, 28)], Cadence.MONTHLY, date(2026, 3, 31)),
        ([date(2027, 12, 31), date(2028, 1, 31)], Cadence.MONTHLY, date(2028, 2, 29)),
        # The 1st fell on a weekend, so the last charge was late.
        (
            [date(2026, 6, 1), date(2026, 7, 1), date(2026, 8, 3)],
            Cadence.MONTHLY,
            date(2026, 9, 1),
        ),
        # The 31st slipped into the next month.
        (
            [date(2026, 1, 31), date(2026, 3, 31), date(2026, 5, 1)],
            Cadence.MONTHLY,
            date(2026, 5, 31),
        ),
        ([date(2027, 2, 28), date(2028, 2, 29)], Cadence.YEARLY, date(2029, 2, 28)),
        ([date(2026, 12, 28)], Cadence.WEEKLY, date(2027, 1, 4)),
    ],
)
def test_next_charge_date(dates: list[date], cadence: Cadence, expected: date) -> None:
    assert next_charge_date(dates, cadence) == expected


def test_advance_clamps_to_short_months() -> None:
    assert advance(date(2028, 1, 31), Cadence.MONTHLY) == date(2028, 2, 29)
    assert advance(date(2027, 11, 30), Cadence.QUARTERLY) == date(2028, 2, 29)
    assert advance(date(2026, 8, 31), Cadence.HALF_YEARLY) == date(2027, 2, 28)


@pytest.mark.parametrize(
    ("next_date", "cadence", "expected_days"),
    [
        (date(2026, 12, 24), Cadence.WEEKLY, [24, 31]),
        (date(2026, 12, 21), Cadence.WEEKLY, [23, 28]),
        (date(2026, 12, 23), Cadence.MONTHLY, [23]),
        (date(2026, 11, 30), Cadence.MONTHLY, [23, 30]),
        (date(2027, 1, 2), Cadence.MONTHLY, []),
    ],
)
def test_due_dates_this_month(next_date: date, cadence: Cadence, expected_days: list[int]) -> None:
    found = due_dates(next_date, cadence, TODAY, date(2026, 12, 31))
    assert [day.day for day in found] == expected_days


def test_double_charge_does_not_hide_a_subscription() -> None:
    rows = monthly("Gym", *["-30"] * 6)
    repeat = charges("Gym", (date(2026, 10, 13), "-30"), first_id=99)
    series = only(detect_recurring([*rows, *repeat], date(2026, 12, 20)))
    assert series.next_date == date(2027, 1, 12)
    assert 99 not in series.charge_ids


def test_bill_that_moves_to_an_earlier_day_is_found_again() -> None:
    before = charges("Power", *((date(2026, month, 25), "-80") for month in range(1, 8)))
    after = charges(
        "Power", *((date(2026, month, 8), "-80") for month in range(8, 13)), first_id=50
    )
    series = only(detect_recurring([*before, *after], date(2026, 12, 20)))
    assert series.next_date == date(2027, 1, 8)


@pytest.mark.parametrize("later", [0, 1, 2])
def test_one_early_payment_counts_for_its_month(later: int) -> None:
    usual = [date(2026, month, 28) for month in range(1, 7)]
    after = [date(2026, month, 28) for month in (8, 9)][:later]
    days = [*usual, date(2026, 7, 20), *after]
    rows = charges("Rent", *((day, "-1450") for day in days))
    series = only(detect_recurring(rows, days[-1]))
    assert series.active
    assert len(series.charge_ids) == len(days)
    assert series.next_date == date(2026, 8 + later, 28)


def test_old_weekly_pattern_does_not_hide_a_current_monthly_one() -> None:
    weekly = charges("Club", *((date(2025, 1, day), "-10") for day in (3, 10, 17, 24)))
    current = charges(
        "Club", *((date(2026, month, 5), "-40") for month in range(1, 13)), first_id=50
    )
    series = only(detect_recurring([*weekly, *current], date(2026, 12, 20)))
    assert (series.cadence, series.active) == (Cadence.MONTHLY, True)


def test_monthly_cost_spreads_other_cadences() -> None:
    assert monthly_cost(Decimal(-10), Cadence.MONTHLY) == Decimal("-10.00")
    assert monthly_cost(Decimal(-12), Cadence.WEEKLY) == Decimal("-52.00")
    assert monthly_cost(Decimal(-100), Cadence.QUARTERLY) == Decimal("-33.33")
    assert monthly_cost(Decimal(-100), Cadence.HALF_YEARLY) == Decimal("-16.67")
    assert monthly_cost(Decimal(-100), Cadence.YEARLY) == Decimal("-8.33")


RISE = [*["-14.99"] * 8, *["-16.99"] * 4]


def add_purchases(*rows: tuple[date, str]) -> list[Charge]:
    """Enough other purchases that the merchant as a whole has no pattern."""
    usual = [(date(2026, month, 20), f"-{month * 31}.50") for month in range(1, 13)]
    return charges("Riverway", *usual, *rows, first_id=50)


@pytest.mark.parametrize("months", [9, 10, 12])
def test_price_rise_among_other_purchases_keeps_the_series(months: int) -> None:
    subscription = charges(
        "Riverway",
        *((date(2026, month, 12), RISE[month - 1]) for month in range(1, months + 1)),
    )
    today = date(2026, months, 15)
    others = [charge for charge in add_purchases() if charge.date <= today]
    series = only(detect_recurring([*subscription, *others], today))
    assert series.active
    assert series.expected_amount == Decimal("-16.99")
    assert series.price_changes == (
        PriceChange(date(2026, 9, 12), Decimal("-14.99"), Decimal("-16.99")),
    )
    assert len(series.charge_ids) == months


def test_unrelated_purchases_do_not_continue_a_canceled_subscription() -> None:
    subscription = charges(
        "Riverway", *((date(2026, month, 12), "-14.99") for month in range(1, 7))
    )
    too_different = add_purchases((date(2026, 7, 12), "-19.50"))
    too_late = add_purchases((date(2026, 7, 18), "-15.99"))
    never_the_same = add_purchases((date(2026, 7, 12), "-13.20"), (date(2026, 8, 12), "-15.90"))
    for others in (too_different, too_late, never_the_same):
        series = only(detect_recurring([*subscription, *others], TODAY))
        assert not series.active
        assert (series.last_date, series.price_changes) == (date(2026, 6, 12), ())


def test_canceled_subscription_does_not_take_over_a_running_one() -> None:
    old = charges("Riverway", *((date(2026, month, 12), "-14.99") for month in range(1, 7)))
    running = charges(
        "Riverway",
        *((date(2026, month, 13), "-16.99") for month in range(3, 13)),
        first_id=20,
    )
    series = only(detect_recurring([*old, *running, *add_purchases()], TODAY))
    assert series.charge_ids == tuple(range(20, 30))
    assert series.price_changes == ()


@pytest.mark.parametrize(
    ("step", "cadence", "next_date"),
    [
        (3, Cadence.QUARTERLY, date(2027, 2, 28)),
        (6, Cadence.HALF_YEARLY, date(2027, 5, 30)),
    ],
)
def test_longer_cadences_need_three_charges(step: int, cadence: Cadence, next_date: date) -> None:
    days = [on_day(add_months(date(2026, 11, 1), -step * back), 31) for back in (2, 1, 0)]
    rows = charges("Ledgerly", *((day, "-45") for day in days))
    series = only(detect_recurring(rows, TODAY))
    assert (series.cadence, series.next_date, series.active) == (cadence, next_date, True)
    assert detect_recurring(rows[1:], TODAY) == []


@pytest.mark.parametrize("count", range(3, 25))
def test_monthly_bill_is_never_quarterly(count: int) -> None:
    """Its amount repeats every third month, and is too uneven to count as one varying bill."""
    amounts = ("-100", "-20", "-300")
    first = add_months(date(2026, 12, 1), 1 - count)
    days = [add_months(first, index).replace(day=5) for index in range(count)]
    uneven = charges("Water", *((day, amounts[i % 3]) for i, day in enumerate(days)))
    assert detect_recurring(uneven, TODAY) == []
    steady = charges("Water", *((day, "-20") for day in days))
    assert only(detect_recurring(steady, TODAY)).cadence is Cadence.MONTHLY


def test_varying_quarterly_bill_is_found() -> None:
    amounts = ("-101", "-96", "-120", "-88", "-93")
    days = [add_months(date(2025, 12, 1), 3 * index).replace(day=4) for index in range(5)]
    series = only(detect_recurring(charges("Water", *zip(days, amounts, strict=True)), TODAY))
    assert (series.cadence, series.expected_amount) == (Cadence.QUARTERLY, Decimal("-93"))


def test_a_bill_can_come_every_two_weeks() -> None:
    days = [date(2026, 10, 7) + timedelta(days=14 * step) for step in range(6)]
    series = only(detect_recurring(charges("Cleaner", *((day, "-60") for day in days)), TODAY))
    assert (series.cadence, series.next_date) == (Cadence.BIWEEKLY, date(2026, 12, 30))


def test_a_plan_that_renews_every_28_days_keeps_its_rhythm() -> None:
    days = [date(2026, 8, 25) + timedelta(days=28 * step) for step in range(5)]
    series = only(detect_recurring(charges("Phone", *((day, "-25") for day in days)), TODAY))
    assert (series.cadence, series.next_date) == (Cadence.MONTHLY, date(2027, 1, 12))
