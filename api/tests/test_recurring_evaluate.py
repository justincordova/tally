import json

from tally.recurring.evaluate import FIXTURES, evaluate


def test_labeled_fixtures_stay_above_the_quality_floor() -> None:
    cases = json.loads(FIXTURES.read_text())
    result = evaluate(cases)
    assert len(cases) >= 25
    assert result.precision >= 0.9, result.false_alarms
    assert result.recall >= 0.8, result.missed


def test_wrong_cadence_counts_as_false_alarm_and_miss() -> None:
    rows = [[f"2026-{month:02}-05", "-10.00"] for month in range(7, 13)]
    stream = {"merchant": "Gym", "cadence": "weekly", "charges": rows}
    result = evaluate([{"name": "mislabeled", "today": "2026-12-23", "streams": [stream]}])
    assert (result.correct, len(result.false_alarms), len(result.missed)) == (0, 1, 1)
