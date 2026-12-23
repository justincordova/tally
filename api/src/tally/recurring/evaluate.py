"""Measure detection against labeled examples: `python -m tally.recurring.evaluate`."""

import json
import sys
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from pathlib import Path
from typing import Any

from tally.models.enums import Cadence
from tally.recurring.detect import detect_recurring
from tally.recurring.types import Charge

FIXTURES = Path(__file__).parents[3] / "tests" / "fixtures" / "recurring.json"


@dataclass
class Result:
    cases: int = 0
    correct: int = 0
    false_alarms: list[str] = field(default_factory=list)
    missed: list[str] = field(default_factory=list)

    @property
    def precision(self) -> float:
        reported = self.correct + len(self.false_alarms)
        return self.correct / reported if reported else 1.0

    @property
    def recall(self) -> float:
        real = self.correct + len(self.missed)
        return self.correct / real if real else 1.0


def read_charges(case: dict[str, Any]) -> tuple[list[Charge], dict[int, int]]:
    """Return a case's charges, and which labeled stream each one came from."""
    charges: list[Charge] = []
    stream_of: dict[int, int] = {}
    for index, stream in enumerate(case["streams"]):
        for day, amount in stream["charges"]:
            charge = Charge(
                id=len(charges) + 1,
                merchant=stream["merchant"],
                date=date.fromisoformat(day),
                amount=Decimal(amount),
            )
            charges.append(charge)
            stream_of[charge.id] = index
    return charges, stream_of


def evaluate(cases: list[dict[str, Any]]) -> Result:
    """Score every case.

    A detected series is correct when its cadence matches the label of the one stream that supplied
    most of its charges. Each stream can be found once. Everything else is a false alarm.
    """
    result = Result(cases=len(cases))
    for case in cases:
        charges, stream_of = read_charges(case)
        waiting = {
            index: Cadence(stream["cadence"])
            for index, stream in enumerate(case["streams"])
            if stream["cadence"]
        }
        for series in detect_recurring(charges, date.fromisoformat(case["today"])):
            sources = [stream_of[charge_id] for charge_id in series.charge_ids]
            main = max(set(sources), key=sources.count)
            is_majority = sources.count(main) * 2 > len(sources)
            if is_majority and waiting.get(main) == series.cadence:
                del waiting[main]
                result.correct += 1
            else:
                result.false_alarms.append(f"{case['name']}: {series.merchant} {series.cadence}")
        result.missed += [
            f"{case['name']}: {case['streams'][index]['merchant']} {cadence}"
            for index, cadence in waiting.items()
        ]
    return result


def main() -> None:
    result = evaluate(json.loads(FIXTURES.read_text()))
    lines = [
        f"Cases: {result.cases}",
        f"Precision: {result.precision:.1%} ({len(result.false_alarms)} false alarms)",
        f"Recall: {result.recall:.1%} ({len(result.missed)} missed)",
        *(f"  False alarm - {name}" for name in result.false_alarms),
        *(f"  Missed - {name}" for name in result.missed),
    ]
    sys.stdout.write("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
