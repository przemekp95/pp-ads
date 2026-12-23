#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
umask 077
[[ ${1:-} =~ ^\.local/ness\.[a-zA-Z0-9]{6}$ ]] || exit 2
for role in ads stream; do
  port=4321
  if [[ $role == stream ]]; then port=4322; fi
  file="$1/$role.env"
  grep -qx 'PP_PROFILE=local' "$file"
  grep -qx 'PP_PROOF=1' "$file"
  grep -Fxq 'PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1' "$file"
  pid=$(ss -Hlntp sport = ":$port" | sed -nE 's/.*127\.0\.0\.1:[0-9]+.*pid=([0-9]+),.*/\1/p')
  [[ $pid =~ ^[0-9]+$ ]]
  grep -Fzxq -- "--env-file=$file" "/proc/$pid/cmdline"
  grep -Fzxq 'dist/apps/api/main.js' "/proc/$pid/cmdline"
  [[ $(readlink "/proc/$pid/cwd") == "$PWD" ]]
done
out=$(mktemp -d .local/d15-choices.XXXXXX)
echo "$out"
export PP_BATCH="$PWD/$out/contexts.json"
trap 'rm -f "$PP_BATCH"' EXIT
proof(){
  env -i PATH="$PATH" PP_BATCH="$PP_BATCH" node --env-file="$1/ads.env" tests/load/d15/contexts.mjs "$2"
}
proof "$1" issue
status=0
k6 run --no-usage-report --quiet --summary-export="$out/k6.json" tests/load/d15/decision.js || status=1
HEAP="-Xms64m -Xmx256m" timeout 24s .local/apache-jmeter-5.6.3/bin/jmeter -n \
  -t tests/load/d15/decision.jmx -l "$out/results.jtl" -j "$out/jmeter.log" -e -o "$out/report" || status=1
proof "$1" verify | tee "$out/oracle.txt"
python3 - "$out/results.jtl" <<'PY'
import csv, sys
with open(sys.argv[1]) as f:
    rows = list(csv.DictReader(f))
if len(rows) != 5 or any(row["success"] != "true" for row in rows):
    sys.exit("JMeter failed: inspect results.jtl")
PY
exit "$status"
