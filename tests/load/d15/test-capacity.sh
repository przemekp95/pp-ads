#!/usr/bin/env bash
set -euo pipefail
inspect() {
  k6 inspect -e PP_HEADROOM="${PP_HEADROOM:-0}" -e PP_MIX="${PP_MIX:-single}" -e PP_RAMP="$5" -e PP_WINDOW="$1" -e PP_RATE="$2" -e PP_VUS="$3" -e PP_DISPOSABLE="$4" \
    -e PP_ADS_IP=10.43.1.1 -e PP_STREAM_IP=10.43.1.2 kube-settle.js
}
inspect 10s 96 24 pp-hpa 1 | python3 -c 'import json,sys; p=json.load(sys.stdin)["scenarios"]["pairs"];assert (p["duration"],p["rate"],p["preAllocatedVUs"])==("10s",96,24)'
inspect 60s 24 24 pp-hpa 0 >/dev/null
for bad in "10s 0 24 pp-hpa" "10s 96 23 pp-hpa" "10s 501 24 pp-hpa" "10s 96 24 external" "60s 96 24 pp-hpa" "10s 96 200 pp-hpa"; do
  read -ra args <<< "$bad"
  if inspect "${args[@]}" 1 >/dev/null 2>&1; then exit 1; fi
done
k6 inspect -e PP_WINDOW=10s -e PP_RATE=96 -e PP_VUS=24 -e PP_DISPOSABLE=pp-hpa -e PP_RAMP=1 \
 -e PP_ADS_IP=10.43.1.1 -e PP_STREAM_IP=10.43.1.2 kube-settle.js | python3 -c 'import json,sys; p=json.load(sys.stdin); assert not p["noConnectionReuse"]'
k6 inspect -e PP_WINDOW=10s -e PP_RATE=224 -e PP_VUS=64 -e PP_DISPOSABLE=pp-hpa -e PP_RAMP=1 \
 -e PP_ADS_IP=10.43.1.1 -e PP_STREAM_IP=10.43.1.2 kube-settle.js | python3 -c 'import json,sys; p=json.load(sys.stdin); assert p["scenarios"]["pairs"]["preAllocatedVUs"]==64'
if PP_MIX=invalid inspect 10s 96 64 pp-hpa 1 >/dev/null 2>&1; then
  echo "invalid campaign mix accepted" >&2
  exit 1
fi
PP_MIX=three inspect 10s 96 64 pp-hpa 1 >/dev/null
if PP_MIX=three inspect 60s 24 24 pp-hpa 0 >/dev/null 2>&1; then exit 1; fi
k6 inspect -e PP_WINDOW=10s -e PP_MIX=single -e PP_RAMP=1 -e PP_PROOF=1 -e PP_DISPOSABLE=pp-hpa settle-loopback.js |
  python3 -c 'import json,sys; p=json.load(sys.stdin); assert p["scenarios"]["pairs"]["iterations"]==40 and not p["hosts"]'
# Reserve generator headroom only on the short, isolated three-campaign ramp.
PP_HEADROOM=1 PP_MIX=three inspect 10s 352 64 pp-hpa 1 | python3 -c 'import json,sys; p=json.load(sys.stdin); s=p["scenarios"]["pairs"]; assert (s["rate"],s["preAllocatedVUs"],s["duration"])==(352,96,"10s"); assert "dropped_iterations" in p["thresholds"]'
if PP_HEADROOM=1 inspect 10s 352 64 pp-hpa 1 >/dev/null 2>&1; then exit 1; fi
if PP_HEADROOM=1 PP_MIX=three inspect 60s 24 24 pp-hpa 0 >/dev/null 2>&1; then exit 1; fi
