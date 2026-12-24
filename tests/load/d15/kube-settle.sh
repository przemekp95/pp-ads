#!/usr/bin/env bash
# Execute only on an isolated pp-hpa guest with the synthetic settlement fixture.
set -euo pipefail
umask 077
[[ $(hostname -s) == pp-hpa && $(id -un) == lab && ${PP_DISPOSABLE:-} == pp-hpa ]]
k() { sudo -n k3s kubectl -n pp-d15 --request-timeout=15s "$@"; }
[[ $(k get nodes -o name) == node/pp-hpa ]]
out=${1:?new output directory}
export PP_MIX=${PP_MIX:-single}
export PP_RAMP=0 PP_VUS=24
case ${2:-} in
  warm) export PP_WINDOW=10s PP_RATE=4 ;;
  step) export PP_RAMP=1 PP_VUS=${4:-24} PP_WINDOW=10s PP_RATE=${3:?rate required} ;;
  measure) export PP_WINDOW=60s PP_RATE=24 ;;
  *) exit 2 ;;
esac
PP_ADS_IP=$(k get service pp-ads -o jsonpath='{.spec.clusterIP}')
PP_STREAM_IP=$(k get service pp-stream -o jsonpath='{.spec.clusterIP}')
[[ $PP_ADS_IP != "$PP_STREAM_IP" ]]
export PP_ADS_IP PP_STREAM_IP
mkdir -- "$out"
snapshot() { k exec -i deploy/pp-ads -- env PP_MIX="$PP_MIX" node --input-type=module < settlement-snapshot.mjs; }
snapshot > "$out/before"
python3 -B -c 'from kube_summary import consistent; import sys; sys.exit(not consistent(list(map(int, input().split()))[:11]))' < "$out/before"
code=0
k6 run --no-usage-report -q --summary-export="$out/result.json" kube-settle.js > "$out/k6.log" 2>&1 || code=$?
snapshot > "$out/after"
python3 -B - "$out" "$PP_RATE" "${PP_WINDOW%s}" <<'PY'
import json
from pathlib import Path
import sys
import os
from kube_summary import arrival_summary, mix_ok, settled_ok

folder = Path(sys.argv[1])
metrics = json.loads((folder / 'result.json').read_text())['metrics']
before, after = [list(map(int, (folder / name).read_text().split())) for name in ('before', 'after')]
print('Cycles', metrics['iterations']['count'], 'debit delta', after[3]-before[3], 'micro-PLN')
for name in ('decision_ms', 'confirm_ms', 'iteration_duration'):
    print(name, *(round(metrics[name][p], 2) for p in ('p(95)', 'p(99)', 'max')))
print(arrival_summary(metrics, int(sys.argv[2])))
if os.environ["PP_MIX"] == "three":
    if not mix_ok(before[11:], after[11:], metrics["iterations"]["count"]):
        sys.exit("Campaign distribution mismatch")
    before, after = before[:11], after[:11]
if not settled_ok(metrics, before, after, int(sys.argv[2]), int(sys.argv[3])):
    sys.exit("Incomplete load, threshold violation or ledger mismatch")
PY
exit "$code"
