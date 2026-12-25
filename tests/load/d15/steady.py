"""Run only against the private local two-replica settlement fixture."""
import argparse
import json
import math
import os
from pathlib import Path
import subprocess
import time

# External drivers may own an already running fixture on the original ports.
RAM = os.getenv("PP_STEADY_TMPFS") == "1"
DB_CONTAINER = "pp-steady500-ram-db" if RAM else "pp-steady500-db"
HERE = Path(__file__).resolve().parent


def assess(m, target, events, baseline=None, burst=False):
    errors = []
    completed = m.get("iterations", {}).get("count", 0)
    if completed < target or completed > target + (0 if burst else 1):
        errors.append("cycles")
    for key in ("confirmed", "deduped"):
        if m.get(key, {}).get("count") != completed:
            errors.append(key)
    if events != 3 * completed:
        errors.append("events")
    if m.get("checks", {}).get("value") != 1 or m.get("checks", {}).get("passes") != 4 * completed:
        errors.append("checks")
    if m.get("http_req_failed", {}).get("value") != 0:
        errors.append("http")
    if not burst and m.get("dropped_iterations", {}).get("count") != 0:
        errors.append("drops")
    for key, limit in [("p(95)", 150), ("p(99)", 300), ("max", 400)]:
        value = m.get("decision_ms", {}).get(key, math.inf)
        if not 0 <= value <= limit:
            errors.append(key)
        if key == "p(95)" and baseline is not None and not value <= baseline * 1.10:
            errors.append("p95 regression >10%")
    return errors


def comparison(previous, current):
    if any(previous.get(k) != current.get(k) for k in ("profile", "io", "storage", "vus", "build")):
        raise ValueError("use the same workload, storage and Oracle IO mode")
    return {
        "p95_ms": current["decision_ms"]["p(95)"] - previous["decision_ms"]["p(95)"],
        "confirmed": current["confirmed"]["count"] - previous["confirmed"]["count"],
        "events": current["events"] - previous["events"],
    }


def wait_delta(before, after):
    result = {}
    for key, counters in after.items():
        waits, micros, slow = (end - start for start, end in zip(before[key], counters))
        if min(waits, micros, slow) < 0:
            raise ValueError("Oracle counters reset during benchmark")
        result[key] = dict(waits=waits, mean_ms=micros / (1000 * waits) if waits else None,
                           over_128ms=slow)
    return result


def commit_delta(before, after):
    if after < before:
        raise ValueError("Oracle commit counter reset during benchmark")
    return after - before


def snapshot():
    query = """whenever sqlerror exit failure
set pages 0 feedback off heading off lines 200
set numwidth 24
alter session set container=FREEPDB1;
select count(*),count(case when status='done' then 1 end) from pp_demo.ad_outbox;
select value from v$sysstat where name='user commits';
with targets as (
 select 'commit' label,'log file sync' event from dual union all
 select 'lock','enq: TX - row lock contention' from dual union all
 select 'buffer','free buffer waits' from dual union all
 select 'cpu','resmgr:cpu quantum' from dual)
select t.label,nvl(e.total_waits,0),nvl(e.time_waited_micro,0),
 nvl((select sum(h.wait_count) from v$event_histogram h
      where h.event=t.event and h.wait_time_milli>128),0)
 from targets t left join v$system_event e on e.event=t.event;
"""
    out = subprocess.check_output(
        ["docker", "exec", "-i", DB_CONTAINER, "sqlplus", "-s", "/", "as", "sysdba"],
        input=query, text=True, timeout=120)
    counts, commits, *rows = out.strip().splitlines()
    total, done = map(int, counts.split())
    counters = {name: tuple(map(int, values)) for name, *values in map(str.split, rows)}
    if set(counters) != {"commit", "lock", "buffer", "cpu"}:
        raise ValueError("incomplete Oracle wait snapshot")
    return total, done, counters, int(commits)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("rate", choices=[500, 550, 600], type=int)
    parser.add_argument("seconds", choices=[0, 10, 60, 900, 3600], type=int)
    compare = parser.add_mutually_exclusive_group()
    compare.add_argument("--baseline", type=Path)
    compare.add_argument("--previous", type=Path)
    args = parser.parse_args()
    if os.getenv("PP_STEADY") != "dual-local" or (not args.seconds and args.rate != 500):
        parser.error("requires PP_STEADY=dual-local, burst uses 500")
    profile = [args.rate, args.seconds]
    reference = None
    io = os.getenv("PP_NESS_IO") or "default"
    storage = "tmpfs" if RAM else "external"
    vus = (320 if RAM else 96) if args.seconds else 500
    build = os.getenv("PP_STEADY_BUILD") or "local"
    source = args.baseline or args.previous
    if source:
        old = json.loads(source.read_text())
        if (old.get("storage") != storage or old.get("vus") != vus or
                old.get("build") != build or old["profile"] != profile or old.get("io") != io):
            parser.error("use the same workload, storage and Oracle IO mode")
        if args.baseline:
            if old["errors"] or not (source.parent / "passed").is_file():
                parser.error("baseline must pass load, plans and audit")
            reference = old["decision_ms"]["p(95)"]
    summary = args.output / "k6.json"
    total, before, initial, commits_before = snapshot()
    if total != before:
        raise SystemExit("fixture backlog")
    args.output.mkdir(mode=0o700)
    start = time.time()
    begin = time.monotonic()
    with (args.output / "run.log").open("w") as log:
        proc = subprocess.run(["k6", "run", "--no-usage-report", "-q", "--summary-export",
            str(summary), str(HERE / "steady.js")], stdout=log, stderr=subprocess.STDOUT,
            env=dict(os.environ, PP_STEADY_VUS=str(vus), RATE=str(args.rate), SECONDS_TEST=str(args.seconds), PP_WINDOW="10s"),
            timeout=args.seconds + 90)
    elapsed = time.monotonic() - begin
    total, done, final, commits_after = snapshot()
    m = json.loads(summary.read_text())["metrics"]
    errors = assess(m, args.rate * (args.seconds or 1), done - before, reference, not args.seconds)
    if total != done:
        errors.append("backlog")
    if proc.returncode:
        errors.append("k6 exit " + str(proc.returncode))
    report = dict(profile=profile, storage=storage, vus=vus, build=build, io=io, start=start, elapsed=elapsed, events=done-before,
                  user_commits=commit_delta(commits_before, commits_after),
                  oracle_waits=wait_delta(initial, final), pending=total-done, errors=errors, baseline_p95=reference,
                  **{k:m.get(k) for k in ("decision_ms", "confirmed", "deduped", "dropped_iterations", "http_req_failed")})
    if source:
        report["delta"] = comparison(old, report)
    data = json.dumps(report, indent=2)
    (args.output / "report.json").write_text(data + "\n")
    print(data)
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
