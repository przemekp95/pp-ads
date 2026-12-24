"""Stop escalation when k6 did not actually finish the requested transactions."""
import json
import sys


def validate(metrics, rate, seconds=30, requests_per_cycle=3):
    cycles = metrics["iterations"]["count"]
    return (
        rate * seconds <= cycles <= rate * seconds + 1
        and metrics["checks"]["passes"] == metrics["http_reqs"]["count"] == requests_per_cycle * cycles
        and metrics["http_req_failed"]["value"] == 0
        and metrics["checks"]["fails"] == 0
        and metrics.get("dropped_iterations", {}).get("count") == 0
        and metrics["decision_ms"]["p(95)"] <= 150
        and metrics["decision_ms"]["p(99)"] <= 300
        and metrics["decision_ms"]["max"] <= 400
    )


if __name__ == "__main__":
    with open(sys.argv[1]) as file:
        data = json.load(file)["metrics"]
    print(sys.argv[2], sys.argv[3], data["iterations"]["count"], data["checks"]["fails"],
          data.get("dropped_iterations", {}).get("count", "missing"),
          *(round(data["decision_ms"][key], 2) for key in ("p(50)", "p(95)", "p(99)", "max")),
          *sys.argv[4:])
    if int(sys.argv[3]):
        sys.exit(int(sys.argv[3]))
    if not validate(data, int(sys.argv[2]), seconds=60 if sys.argv[4:] == ["60s"] else 30):
        sys.exit(1)


def soak_ok(metrics, releases):
    return validate(metrics, 4, seconds=60) and releases == metrics["iterations"]["count"]


def consistent(row):
    """Dedicated ledger, one 20,000 micro-PLN debit per cycle."""
    if len(row) == 11:
        *row, released = row
        if released < 0:
            return False
        row[0] -= released
        row[1] -= released
    if len(row) != 10:
        return False
    n = row[0]
    return n >= 0 and row == [n, n, n, *([n * 20000] * 4), n, 0, 0]


def settled_ok(metrics, before, after, rate, seconds):
    return (
        validate(metrics, rate, seconds, requests_per_cycle=4)
        and consistent(before)
        and consistent(after)
        and after[10:] == before[10:]
        and after[0] - before[0] == metrics["iterations"]["count"]
        == metrics["confirmed"]["count"] == metrics["deduped"]["count"]
    )


def mix_ok(before, after, cycles):
    """Single k6 instance, iterationInTest starts at zero in each step."""
    return len(before) == len(after) == 3 and all(
        a >= 0 and b - a == (cycles + 2 - i) // 3
        for i, (a, b) in enumerate(zip(before, after))
    )


def arrival_summary(metrics, rate):
    """Mean time per VU at target rate. Percentiles alone cannot prove saturation."""
    limit = metrics["vus_max"]["max"]
    missed = metrics.get("dropped_iterations", {}).get("count", "missing")
    # k6 counts true samples in a Rate as passes, including http_req_failed.
    errors = metrics["http_req_failed"]["passes"]
    return (f"VU limit {limit}, mean cycle budget {1000 * limit / rate:.2f} ms, "
            f"cycle avg {metrics['iteration_duration']['avg']:.2f} ms, cycle p95 {metrics['iteration_duration']['p(95)']:.2f} ms, "
            f"missed starts {missed}, HTTP failures {errors}")
