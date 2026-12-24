#!/usr/bin/env bash
# Disposable pp-hpa VM only. Run from the directory containing the k6 scripts.
set -euo pipefail
umask 077
out=${1:?output directory required}
rates=(1 2 4 8 12 16 24 32 48 64)
if (( $# > 1 )); then
  [[ $# == 2 && $2 =~ ^[1-9][0-9]{0,2}$ ]] || exit 2
  [[ " ${rates[*]} " == *" $2 "* ]] || (( $2 > 64 && $2 <= 500 )) || exit 2
  rates=("$2")
fi
[[ $(hostname -s) == pp-hpa && $(id -un) == lab ]] || exit 2
k=(sudo -n k3s kubectl -n pp-d15 --request-timeout=5s)
[[ $("${k[@]}" get nodes -o name) == node/pp-hpa ]] || exit 2
ads=$("${k[@]}" get service pp-ads -o jsonpath='{.spec.clusterIP}')
stream=$("${k[@]}" get service pp-stream -o jsonpath='{.spec.clusterIP}')
[[ $ads != "$stream" ]] || exit 2
for svc in pp-ads pp-stream; do
  [[ $("${k[@]}" get hpa "$svc" -o jsonpath='{.spec.scaleTargetRef.name}') == "$svc" ]] || exit 2
done
mkdir -p -- "$out"
(set -C; : >"$out/summary.txt")
stamp() { date -u +%FT%TZ; }
sample() {
  stamp
  "${k[@]}" get hpa,pods -o wide
}
sample >"$out/hpa-pods.log"
for rate in "${rates[@]}"; do
  code=0
  start=$(stamp)
  json="$out/steps-$rate.json"
  PP_VUS="${PP_VUS:-24}" PP_WINDOW=10s PP_RATE="$rate" PP_ADS_IP="$ads" PP_STREAM_IP="$stream" \
    k6 run --no-usage-report --quiet --summary-export="$json" kube-steps.js \
    >"$out/steps-$rate.log" 2>&1 &
  load=$!
  trap 'kill "$load" 2>/dev/null || true; wait "$load" || true' EXIT
  trap 'exit 130' INT TERM
  while kill -0 "$load" 2>/dev/null; do
    sample >>"$out/hpa-pods.log"
    sleep 3
  done
  wait "$load" || code=$?
  trap - EXIT INT TERM
  end=$(stamp)
  if [[ ${PP_K6_TRACE:-} == 1 ]]; then
    # HPA may be creating or removing a pod when this snapshot is taken.
    # Preserve the k6 outcome independently of the optional diagnostic sample.
    if ! "${k[@]}" logs -l app=pp-ads --prefix --since-time="$start" --tail=-1 2>"$out/trace-$rate.err" |
      awk '/ PP_K6 [{]/{print}' >"$out/trace-$rate.txt"; then
      echo "Incomplete diagnostic logs for $rate/s" >&2
    fi
  fi
  echo "$code" >"$out/steps-$rate.status"
  python3 -B kube_summary.py "$json" "$rate" "$code" "$start" "$end" | tee -a "$out/summary.txt"
  sleep 3
done
