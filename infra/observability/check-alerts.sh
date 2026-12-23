#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
docker run --rm --pull=never --network none --read-only --tmpfs /tmp:rw,mode=1777 --cap-drop=ALL --security-opt=no-new-privileges \
  -v "$PWD:/proof:ro" -w /proof --entrypoint /bin/promtool prom/prometheus:v3.5.0 test rules alerts.test.yml
