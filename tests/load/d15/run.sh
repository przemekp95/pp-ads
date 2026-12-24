#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
umask 077
out=$(mktemp -d .local/d15-load.XXXXXX)
echo "$out"
k6 run --no-usage-report --quiet --summary-export="$out/k6.json" tests/load/d15/health.js
HEAP="-Xms64m -Xmx256m" timeout 12s .local/apache-jmeter-5.6.3/bin/jmeter -n \
  -t tests/load/d15/health.jmx -l "$out/results.jtl" -j "$out/jmeter.log" -e -o "$out/report"
python3 - "$out/results.jtl" <<'PY'
import csv, sys
with open(sys.argv[1]) as f:
    rows = list(csv.DictReader(f))
if len(rows) != 5 or any(row["success"] != "true" for row in rows):
    sys.exit("JMeter failed: inspect results.jtl")
print("JMeter passed 5/5")
PY
