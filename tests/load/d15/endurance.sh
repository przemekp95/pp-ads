#!/usr/bin/env bash
# Run only against the dedicated local Ness profile, after the smoke test.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
dir=${1:?Ness evidence directory}
[[ $dir =~ ^\.local/ness\.[a-zA-Z0-9]{6}$ ]]
exec 9>>.local/pp-ness-ci-18093.lock
flock -n 9 || exit 1
pids=()
for role in ads stream;do
 port=4321
 if [[ $role == stream ]];then port=4322;fi
 file="$dir/$role.env"
 grep -qx 'PP_PROFILE=local' "$file"
 grep -qx 'PP_PROOF=1' "$file"
 grep -Fxq 'PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1' "$file"
 pid=$(ss -Hlntp sport = ":$port" | sed -nE 's/.*127\.0\.0\.1:[0-9]+.*pid=([0-9]+),.*/\1/p')
 [[ $pid =~ ^[0-9]+$ ]]
 grep -Fzxq -- "--env-file=$file" "/proc/$pid/cmdline"
 grep -Fzxq 'dist/apps/api/main.js' "/proc/$pid/cmdline"
 [[ $(readlink "/proc/$pid/cwd") == "$PWD" ]]
 pids+=("$pid")
done
out=$(mktemp -d .local/end-results.XXXXXX)
echo "$out"
if [[ ${2:-} == --steps ]]; then
  status=0
  for rate in 1 2 4 8 12 16 24 32 48 64; do
    code=0
    PP_WINDOW=10s PP_RATE="$rate" k6 run --no-usage-report --quiet \
      --summary-export="$out/$rate.json" tests/load/d15/steps.js >"$out/$rate.log" 2>&1 || code=$?
    if ((code)); then exit "$code"; fi
    if ! python3 - "$out/$rate.json" "$rate" "$code" <<'PYTHON'
import json, sys
with open(sys.argv[1]) as file:
    metrics = json.load(file)["metrics"]
d = metrics["decision_ms"]
errors = metrics["checks"]["fails"]
dropped = metrics["dropped_iterations"]["count"]
print(sys.argv[2], sys.argv[3], metrics["iterations"]["count"], errors, dropped,
      *(round(d[key], 2) for key in ("p(50)", "p(95)", "p(99)", "max")))
if errors or dropped or d["p(95)"] > 300:
    sys.exit(1)
PYTHON
    then exit 1; fi
    sleep 3
  done
  exit "$status"
fi
date -u +%FT%TZ >"$out/start"
PP_WINDOW=60s k6 run --no-usage-report --quiet --summary-export="$out/summary.json" --out "csv=$out/metrics.csv.gz" tests/load/d15/endurance.js >"$out/k6.log" 2>&1 &
load=$!
# Called indirectly by the EXIT trap.
# shellcheck disable=SC2329
cleanup(){
 kill -TERM "$load" 2>/dev/null || true
 wait "$load" || true
}
trap 'cleanup' EXIT
trap 'exit 130' INT TERM
while kill -0 "$load" 2>/dev/null; do
 for pid in "${pids[@]}";do
  printf '%s %s %s\n' "$(date -u +%FT%TZ)" "$pid" "$(awk '/^VmRSS:/{print $2}' "/proc/$pid/status")" >>"$out/rss"
 done
 sleep 30
done
status=0
wait "$load" || status=$?
trap - EXIT
date -u +%FT%TZ >"$out/end"
exit "$status"
