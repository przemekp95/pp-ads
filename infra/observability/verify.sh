#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]]
[[ ${DOCKER_HOST:-unix://} == unix://* ]]
mode=live
if [[ ${1:-} == --cycle ]]; then
  mode=cycle
  set -- 4321 4322 18093
fi
for port in "$@"; do
  case $port in
    4321|4322|18093) ;;
    *) echo "Expected only 4321, 4322 or 18093" >&2; exit 2 ;;
  esac
done
tmp=$(mktemp -d)
prom=""
graf=""
relay=""
probe=""
cleanup() {
  if [[ -n "$relay" ]]; then kill "$relay" 2>/dev/null || true; wait "$relay" || true; fi
  if [[ -n "$probe" ]]; then docker rm -f "$probe" >/dev/null 2>&1 || true; fi
  if [[ -n "$graf" ]]; then docker rm -f "$graf" >/dev/null; fi
  if [[ -n "$prom" ]]; then docker rm -f "$prom" >/dev/null; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
if [[ $# == 0 ]]; then
  echo 'Synthetic test only'
  set -- 4322
  mode=synthetic
else
  python3 -B relay.py "$tmp/relay" "$@" & relay=$!
fi
targets=$(printf '"127.0.0.1:%s", ' "$@")
sed -e 's/scrape_interval: 15s/scrape_interval: 1s/' -e "s/targets: .*/targets: [${targets%, }]/" prometheus.yml > "$tmp/prom.yml"
chmod 644 "$tmp/prom.yml"
base=(docker run --pull=never --rm --cap-drop=ALL --security-opt=no-new-privileges)
prom=$("${base[@]}" -d --network none --tmpfs /prometheus:rw,mode=1777 \
  -v "$PWD/alerts.yml:/etc/prometheus/alerts.yml:ro" \
  -v "$tmp/prom.yml:/etc/prometheus/prometheus.yml:ro" prom/prometheus:v3.5.0 \
  --config.file=/etc/prometheus/prometheus.yml --storage.tsdb.path=/prometheus --web.listen-address=127.0.0.1:9090)
graf=$("${base[@]}" -d --network "container:$prom" --tmpfs /var/lib/grafana:rw,mode=1777 \
  -v "$PWD/datasource.yml:/etc/grafana/provisioning/datasources/pp.yml:ro" \
  -v "$PWD/dashboards.yml:/etc/grafana/provisioning/dashboards/pp.yml:ro" \
  -v "$PWD/dashboard.json:/tmp/pp-dashboards/dashboard.json:ro" \
  -e GF_SERVER_HTTP_ADDR=127.0.0.1 -e GF_AUTH_ANONYMOUS_ENABLED=true -e GF_AUTH_ANONYMOUS_ORG_ROLE=Viewer \
  -e GF_SECURITY_DISABLE_INITIAL_ADMIN_CREATION=true -e GF_ANALYTICS_REPORTING_ENABLED=false \
  -e GF_ANALYTICS_CHECK_FOR_UPDATES=false -e GF_ANALYTICS_CHECK_FOR_PLUGIN_UPDATES=false \
  -e GF_PLUGINS_PREINSTALL_DISABLED=true grafana/grafana:12.1.0)
probe=$(docker run --pull=never --cap-drop=ALL --security-opt=no-new-privileges -d --user "$(id -u):$(id -g)" --network "container:$prom" -v "$tmp:/samples:ro" -v "$PWD/verify.py:/verify.py:ro" \
  python:3.11-slim python -uB /verify.py "$mode" "$@")
docker logs -f "$probe" &
logs=$!
wait "$logs"

[[ $(docker wait "$probe") == 0 ]]
