#!/usr/bin/env bash
# Run from perf on the disposable synthetic pp-hpa lab, with no other writers.
set -euo pipefail
umask 077
[[ $(hostname -s) == pp-hpa && $(id -un) == lab ]]
k=(sudo -n k3s kubectl -n pp-d15 --request-timeout=30s)
[[ $("${k[@]}" get nodes -o name) == node/pp-hpa ]]
bash io-check.sh
out=${1:?new output directory required}
mkdir -- "$out"
trap 'echo "$?" >"$out/status"' EXIT
service() { "${k[@]}" get service "$1" -o jsonpath='{.spec.clusterIP}'; }
ads=$(service pp-ads)
stream=$(service pp-stream)
[[ -n $ads && -n $stream && $ads != "$stream" ]]
for svc in pp-ads pp-stream; do
  [[ $("${k[@]}" get hpa "$svc" -o jsonpath='{.spec.scaleTargetRef.name}') == "$svc" ]]
done
snapshot() {
  date -u +%FT%TZ >"$out/$1.time"
  cat /proc/pressure/io >"$out/$1.io"
  "${k[@]}" get pods,hpa >"$out/$1.pods"
  "${k[@]}" exec -i pp-demo -- sqlplus -s "/ as sysdba" >"$out/$1.sqlout" <<'SQL'
whenever sqlerror exit failure
set heading off feedback off pages 0 lines 200 trimspool on
select to_char(startup_time,'YYYYMMDDHH24MISS') from v$instance;
select event,total_waits,time_waited_micro from v$system_event
where event in ('log file sync','log file parallel write','enq: TX - row lock contention');
alter session set container=FREEPDB1;
select count(*) from pp_demo.ad_hold;
select count(*) from pp_demo.ad_settlement;
select count(*) from pp_demo.ad_hold h join pp_demo.ad_settlement s on s.occurrence=h.occurrence
where h.state='released' and s.result_state='released' and s.debit_micros=0;
exit
SQL
}
reconciled() {
  python3 -B - "$out/$1.sqlout" <<'PY'
import sys
lines = [line.strip() for line in open(sys.argv[1]) if line.strip()]
counts = list(map(int, lines[-3:]))
if len(counts) != 3 or len(set(counts)) != 1:
    sys.exit("Unreconciled synthetic ledger")
print("released", counts[0])
PY
}
snapshot before
reconciled before
code=0
PP_RATE=4 PP_WINDOW=60s PP_ADS_IP="$ads" PP_STREAM_IP="$stream" \
  k6 run --no-usage-report --quiet --summary-export="$out/metrics.json" kube-soak.js \
  >"$out/k6.log" 2>&1 || code=$?
echo "$code" >"$out/k6.status"
sleep 10
snapshot after
if ! reconciled after; then
  # The first snapshot remains authoritative. Allow a full hold TTL plus
  # two expiry sweeps from the end of traffic for diagnostic evidence.
  sleep 60
  snapshot expired
  reconciled expired || echo "Ledger still inconsistent after expiry" >&2
  exit 1
fi
python3 -B - "$out" <<'PY'
import json
import sys
from pathlib import Path
from kube_summary import soak_ok
out = Path(sys.argv[1])
before, after = [(out / (stage + ".sqlout")).read_text().split() for stage in ("before", "after")]
metrics = json.loads((out / "metrics.json").read_text())["metrics"]
print(metrics["decision_ms"], metrics["iterations"], metrics["checks"], metrics.get("dropped_iterations", "missing"))
if before[0] != after[0] or not soak_ok(metrics, int(after[-1]) - int(before[-1])):
    sys.exit("Instance changed or soak failed")
PY
exit "$code"
