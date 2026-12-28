"""Follow the bills that the user set up. Pure: no database and no clock."""

from collections.abc import Mapping, Sequence
from datetime import date, timedelta
from decimal import Decimal

from tally.models import RecurringSeries
from tally.models.enums import Cadence
from tally.recurring.detect import MAX_PRICE_CHANGE, RULES, same_price
from tally.recurring.merchants import group_by_merchant
from tally.recurring.schedule import advance, due_after, on_day, step_back
from tally.recurring.types import Charge

TOLERANCE = {rule.cadence: timedelta(days=rule.tolerance) for rule in RULES}
# How much a bill can change when it is the merchant's only charge since the last one.
MAX_ONLY_CHARGE_CHANGE = Decimal("0.6")


def find_charge(
    charges: Sequence[Charge], due: date, amount: Decimal, cadence: Cadence, change: Decimal
) -> Charge | None:
    """The charge closest to a due date, if one is near it and costs about the same."""
    similar = [
        charge
        for charge in charges
        if abs(charge.date - due) <= TOLERANCE[cadence]
        and abs(charge.amount - amount) <= abs(amount) * change
    ]
    return min(similar, key=lambda charge: (abs((charge.date - due).days), charge.id), default=None)


class Follower:
    """One series, and the charges from its merchant that no other manual series has."""

    def __init__(self, series: RecurringSeries, free: list[Charge], linked: list[Charge]) -> None:
        self.series = series
        self.free = free
        self.linked = sorted(linked, key=lambda charge: (charge.date, charge.id))

    def link(self, charge: Charge) -> None:
        self.free.remove(charge)
        self.linked.append(charge)
        self.linked.sort(key=lambda charge: (charge.date, charge.id))

    def between(self, after: date, before: date) -> list[Charge]:
        return [charge for charge in self.free if after < charge.date < before]

    def link_last(self) -> None:
        """Take back the last charge, which loses its link while it is excluded, for example."""
        series = self.series
        if any(charge.date >= series.last_date for charge in self.linked):
            return
        same_day = [charge for charge in self.free if charge.date == series.last_date]
        amount = series.expected_amount
        if last := find_charge(
            same_day, series.last_date, amount, series.cadence, MAX_PRICE_CHANGE
        ):
            self.link(last)

    def link_earlier(self) -> None:
        """Link past charges, so that detection doesn't list the same bill a second time."""
        cadence = self.series.cadence
        current = self.linked[-1]
        while earlier := find_charge(
            [charge for charge in (*self.free, *self.linked) if charge.date < current.date],
            step_back(current.date, cadence),
            current.amount,
            cadence,
            MAX_PRICE_CHANGE,
        ):
            if earlier not in self.linked:
                self.link(earlier)
            current = earlier

    def link_until_next(self) -> None:
        """Link charges between the last one and the next date the user chose."""
        cadence = self.series.cadence
        last = self.linked[-1]
        while later := find_charge(
            self.between(last.date, self.series.next_date - TOLERANCE[cadence]),
            advance(last.date, cadence),
            last.amount,
            cadence,
            MAX_PRICE_CHANGE,
        ):
            self.link(later)
            last = later

    def find_next(self, today: date) -> tuple[Charge, date] | None:
        """The next charge and its due date, which is later if the bill skipped some."""
        series = self.series
        due = series.next_date
        while due - TOLERANCE[series.cadence] <= today:
            later = self.between(series.last_date, due + TOLERANCE[series.cadence] * 2)
            change = MAX_ONLY_CHARGE_CHANGE if len(later) == 1 else MAX_PRICE_CHANGE
            if found := find_charge(later, due, series.expected_amount, series.cadence, change):
                return found, due
            due = self.after(due)
        return None

    def after(self, due: date) -> date:
        return due_after(due, [charge.date for charge in self.linked], self.series.cadence)

    def note_price(self, charge: Charge) -> None:
        """Remember a new price, unless the bill is one that varies anyway."""
        series = self.series
        old = series.expected_amount
        steady = all(same_price(past.amount, old) for past in self.linked[-2:])
        if steady and not same_price(charge.amount, old):
            series.previous_amount = old
            series.price_changed_on = charge.date

    def follow(self, today: date) -> None:
        series = self.series
        self.link_last()
        if self.linked:
            self.link_earlier()
            self.link_until_next()
            series.last_date = self.linked[-1].date
        while series.next_date <= series.last_date:
            series.next_date = self.after(series.next_date)
        while found := self.find_next(today):
            charge, due = found
            self.note_price(charge)
            self.link(charge)
            series.last_date = charge.date
            series.expected_amount = charge.amount
            series.next_date = self.after(due)
        # An unpaid bill is given until its month is over. Then the next one is what matters.
        while today > max(
            series.next_date + TOLERANCE[series.cadence], on_day(series.next_date, 31)
        ):
            series.next_date = self.after(series.next_date)


def follow_manual(
    manual: Sequence[RecurringSeries],
    charges: Sequence[Charge],
    linked_to: Mapping[int, int | None],
    today: date,
) -> dict[int, int]:
    """Link charges to the series the user set up, and move their next dates along."""
    if not manual:
        return {}
    ids = {series.id for series in manual}
    taken = {
        charge.id: series_id
        for charge in charges
        if (series_id := linked_to.get(charge.id)) is not None and series_id in ids
    }
    groups = group_by_merchant(charges).values()
    for series in manual:
        same_merchant = [
            charge
            for group in groups
            if any(
                taken.get(charge.id) == series.id or charge.merchant == series.merchant
                for charge in group
            )
            for charge in group
        ]
        follower = Follower(
            series,
            free=[charge for charge in same_merchant if charge.id not in taken],
            linked=[charge for charge in same_merchant if taken.get(charge.id) == series.id],
        )
        follower.follow(today)
        taken.update({charge.id: series.id for charge in follower.linked})
    return taken
