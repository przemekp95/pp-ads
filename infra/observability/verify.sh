#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[[ $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]]
[[ ${DOCKER_HOST:-unix://} == unix://* ]]
for port in "$@"; do
  case $port in
    4321|4322|18093) ;;
    *) echo "Expected only 4321, 4322 or 18093" >&2; exit 2 ;;
  esac
done
tmp=$(mktemp -d)
prom=""
graf=""
cleanup() {
  if [[ -n "$graf" ]]; then docker rm -f "$graf" >/dev/null; fi
  if [[ -n "$prom" ]]; then docker rm -f "$prom" >/dev/null; fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
if [[ $# == 0 ]]; then
  echo 'Synthetic test only'
  set -- 4322
  for status in 1 2 3 4 5; do
    echo "pp_http_requests_total{service=\"stream\",status=\"${status}xx\"} $status"
  done > "$tmp/4322"
else
  for port in "$@"; do
    curl -fsS --noproxy '*' --max-time 3 --max-filesize 4096 "http://127.0.0.1:$port/metrics" > "$tmp/$port"
  done
fi
targets=$(printf '"127.0.0.1:%s", ' "$@")
sed -e 's/scrape_interval: 15s/scrape_interval: 1s/' -e "s/targets: .*/targets: [${targets%, }]/" prometheus.yml > "$tmp/prom.yml"
chmod 644 "$tmp/prom.yml"
base=(docker run --pull=never --rm --cap-drop=ALL --security-opt=no-new-privileges)
prom=$("${base[@]}" -d --network none --tmpfs /prometheus:rw,mode=1777 \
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
"${base[@]}" --user "$(id -u):$(id -g)" --network "container:$prom" -v "$tmp:/samples:ro" -v "$PWD/verify.py:/verify.py:ro" \
  python:3.11-slim python -B /verify.py "$@"
