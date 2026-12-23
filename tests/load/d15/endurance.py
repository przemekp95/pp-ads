"""Aggregate completed Ness load evidence. Do not retain request payloads."""

import csv
import gzip
import json
import math
import sys
from pathlib import Path


def distribution(values):
    data = sorted(values)
    if not data or not all(math.isfinite(x) and x >= 0 for x in data):
        raise ValueError("Missing or invalid latency")
    return {
        "p50": data[math.ceil(len(data) * 0.5) - 1],
        "p95": data[math.ceil(len(data) * 0.95) - 1],
        "p99": data[math.ceil(len(data) * 0.99) - 1],
        "max": data[-1],
    }


def assess(duration, pairs, failures, dropped, latency, http):
    checks = {
        "duration": 7198 <= duration <= 7205,
        "coverage": 28800 <= pairs <= 28804,
        "failed": failures == 0,
        "dropped": dropped is None or dropped == 0,
        "requests": http is None or http == 3 * pairs,
        "p95": latency["p95"] <= 150,
        "p99": latency["p99"] <= 300,
        "max": latency["max"] <= 400,
    }
    return [k for k, v in checks.items() if not v]


def report(samples, failures, dropped, http):
    samples.sort()
    duration = samples[-1][0] - samples[0][0]
    latency = distribution([v for _, v in samples])
    windows = {}
    for stamp, value in samples:
        windows.setdefault(int((stamp - samples[0][0]) // 600), []).append(value)
    misses = assess(duration, len(samples), failures, dropped, latency, http)
    if any(not 2376 <= len(windows.get(k, [])) <= 2424 for k in range(12)):
        misses.append("cadence")
    return {
        "start": samples[0][0],
        "finish": samples[-1][0],
        "http_measured": http,
        "pairs": len(samples),
        "duration": round(duration, 3),
        "rate": round(len(samples) / max(1, duration), 3),
        "failures": failures,
        "dropped": dropped,
        "latency": latency,
        "windows": [
            dict(minute=k * 10, count=len(v), **distribution(v))
            for k, v in windows.items()
        ],
        "misses": misses,
    }


def jmeter(file):
    with file.open() as stream:
        rows = list(csv.DictReader(stream))
    data = [
        (int(r["timeStamp"]) / 1000, int(r["responseMessage"].split("=")[1]) / 1000)
        for r in rows
        if r["success"] == "true" and r["responseMessage"].startswith("decision_us=")
    ]
    # Only a successful sampler proves all three requests. No dropped counter in JMeter.
    return report(data, len(rows) - len(data), None, None)


def playback(root):
    qoe, misses = [], []
    for name in ("qoe.log", "qoe-continuation.log"):
        path = root / name
        if name != "qoe.log":
            if not path.exists():
                continue
            misses.append("interrupted")
        for line in path.read_text().splitlines():
            try:
                qoe.append(json.loads(line))
            except json.JSONDecodeError:
                if "invalid log" not in misses:
                    misses.append("invalid log")
    if [q["run"] for q in qoe] != list(range(1, 173)):
        misses.append("incomplete")
    for q in qoe:
        if (
            q.get("confirmed") != 3
            or q["segments"] != 21
            or q["errors"]
            or q["rate"] != 1
            or q["seconds"] < 41.9
            or q["frames"] - q["dropped"] <= 990
        ):
            misses.append(q["run"])
    video = {
        key: sum(row.get(key, 0) for row in qoe if key != "confirmed" or row.get(key) == 3)
        for key in ("seconds", "segments", "confirmed", "frames", "dropped",
                    "errors", "stalls", "stallMs")
    }
    starts = [row["startupMs"] for row in qoe if row.get("startupMs") is not None]
    video["startup"] = distribution(starts) if starts else None
    if len(starts) != 172:
        misses.append("startup")
    video["runs"] = len(qoe)
    video["misses"] = misses
    return video


def aggregate(root):
    folder = root / ".local" / Path((root / "run.log").read_text().strip()).name
    metrics = json.loads((folder / "summary.json").read_text())["metrics"]
    with gzip.open(folder / "metrics.csv.gz", "rt") as source:
        samples = [
            (int(r["timestamp"]), float(r["metric_value"]))
            for r in csv.DictReader(source)
            if r["metric_name"] == "decision_ms"
        ]
    k6 = report(
        samples,
        metrics["checks"]["fails"],
        metrics["dropped_iterations"]["count"],
        metrics["http_reqs"]["count"],
    )
    if (
        metrics["iterations"]["count"] != len(samples)
        or metrics["checks"]["passes"] != 3 * len(samples)
        or metrics["http_req_failed"]["value"]
    ):
        k6["misses"].append("checks")
    jm = jmeter(root / "jm.jtl")
    overlap = min(k6["finish"], jm["finish"]) - max(k6["start"], jm["start"])
    if overlap < 7000:
        k6["misses"].append("overlap")
    video = playback(root)
    rss = {}
    for line in (folder / "rss").read_text().splitlines():
        _, pid, kib = line.split()
        rss.setdefault(pid, []).append(int(kib))
    if len(rss) != 2 or min(map(len, rss.values())) < 235:
        raise ValueError("Missing RSS")
    memory = {
        role: {"start": v[0], "end": v[-1], "peak": max(v), "samples": len(v)}
        for role, v in zip(("ads", "stream"), rss.values())
    }
    smoke = json.loads((root / "smoke.json").read_text())["metrics"]
    warm = jmeter(root / "jm-smoke.jtl")
    if smoke["checks"]["fails"] or warm["failures"]:
        raise ValueError("Smoke failure")
    status = {
        name: int((root / (name + ".status")).read_text())
        for name in ("run", "jm", "qoe")
    }
    return {
        "overlap": overlap,
        "k6": k6,
        "jmeter": jm,
        "hls": video,
        "rssKiB": memory,
        "exit": status,
        "releases": smoke["iterations"]["count"]
        + warm["pairs"]
        + k6["pairs"]
        + jm["pairs"],
        "confirmations": video["confirmed"],
    }


if __name__ == "__main__":
    result = aggregate(Path(sys.argv[1]))
    print(json.dumps(result, indent=2))
    if (
        result["k6"]["misses"]
        or result["jmeter"]["misses"]
        or result["hls"]["misses"]
        or any(result["exit"].values())
    ):
        sys.exit(1)
