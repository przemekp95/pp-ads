#!/usr/bin/env bash
# Fresh synthetic demo. Never reuse an existing Oracle instance or port.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
for port in 1521 4321 4322 18093; do
  if [[ -n $(ss -lntH sport = ":$port") ]]; then echo "Busy port $port" >&2; exit 1; fi
done
source scripts/oracle-ram.sh
mode=oracle
trace_demo=${PP_TRACE_DEMO:-0}
if [[ $trace_demo == 1 ]]; then
  [[ ${PP_TEMPO:-0} == 0 && -z $(ss -lntH sport = :14322) ]] || exit 1
fi
if [[ ${PP_MEASURE:-0} == 1 ]]; then mode=benchmark; fi
oracle_admit "$mode" scripts/ness.sh "$@"
mkdir -p .local
dir=$(mktemp -d .local/ness.XXXXXX)
echo "Evidence $dir"
stop() { if [[ -n $1 ]]; then kill -TERM "$1" 2>/dev/null || true; wait "$1" || true; fi; }
monitor_phase(){
  for _ in {1..50}; do
    if grep -q "^$1" "$dir/monitor.log"; then return; fi
    kill -0 "$monitor" 2>/dev/null || break
    sleep 1
  done
  echo "Monitoring failure: $1" >&2
  return 1
}
dashboard= ads= stream= hub= oracle= monitor= collector= recovery= tv=
cleanup(){
  stop "$dashboard"
  stop "${collector:-}"
  stop "${recovery:-}"
  stop "${tv:-}"
  stop "${monitor:-}"
  stop "${ads:-}"; stop "${stream:-}"; stop "${hub:-}"
  rm -f "$dir"/*.env
  if [[ -n ${oracle:-} ]]; then docker rm -fv "$oracle" >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
tempo=${PP_TEMPO:-0}
node_flags=()
tempo_socket=
if [[ $tempo == 1 ]]; then
  tempo_socket=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
  [[ $tempo_socket == unix:///* && -S ${tempo_socket#unix://} ]]
  [[ -z ${DOCKER_HOST:-} || $DOCKER_HOST == "$tempo_socket" ]]
  docker --host "$tempo_socket" compose -p pp-ness-tempo -f infra/tempo/compose.yaml exec -T grafana \
    curl -fsS --max-time 5 http://tempo:3200/ready >/dev/null
  node_flags+=(--import=./infra/tempo/preload.mjs)
fi
for name in ads stream; do
 printf 'PP_PROFILE=local\nPP_PROOF=1\nPP_DB_CONNECT=127.0.0.1:1521/FREEPDB1\n' >"$dir/$name.env"
done
printf 'PP_ALLOW_SYNTHETIC_PLAYER=1\n' >>"$dir/ads.env"
printf 'ISSUER_KEY=%s\n' "$(openssl rand -hex 32)" | tee -a "$dir/ads.env" >>"$dir/stream.env"
printf 'DB_PASS=D%s\n' "$(openssl rand -hex 14)" >>"$dir/ads.env"
printf 'STREAM_PASS=S%s\n' "$(openssl rand -hex 14)" >>"$dir/stream.env"
for key in AUTHOR_TOKEN REVIEWER_TOKEN REPORT_SIGNING_KEY;do echo "$key=$(openssl rand -hex 32)" >>"$dir/ads.env"; done
echo "MEDIA_ADMIN_TOKEN=$(openssl rand -hex 32)" >>"$dir/stream.env"
sed -n 's/^DB_PASS=/APP_USER_PASSWORD=/p' "$dir/ads.env" >"$dir/docker.env"
start_ram_oracle oracle "$(awk '/image:/{print $2}' compose.yaml)" "$ORACLE_RAM_GIB" \
  --env-file "$dir/docker.env" -e APP_USER=PP_DEMO -e ORACLE_RANDOM_PASSWORD=yes -p 127.0.0.1:1521:1521
for _ in {1..120}; do docker exec "$oracle" healthcheck.sh >/dev/null 2>&1 && break; sleep 1; done
docker exec "$oracle" healthcheck.sh
if [[ ${PP_NESS_IO:-} == direct ]]; then
 docker exec -i "$oracle" sqlplus -s -L / as sysdba >"$dir/direct-io" <<'SQL'
whenever sqlerror exit failure
show parameter filesystemio_options
alter system set filesystemio_options='SETALL' scope=spfile;
shutdown immediate
startup
show parameter filesystemio_options
exit
SQL
 grep -Eq "^filesystemio_options[[:space:]]+string[[:space:]]+SETALL" "$dir/direct-io"
 docker exec "$oracle" healthcheck.sh
fi
grep ^STREAM_PASS "$dir/stream.env" | bash scripts/stream-bootstrap.sh | docker exec -i "$oracle" sqlplus -s -L / as sysdba >"$dir/bootstrap"
for name in media-library ingest webhook publication-keys editorial delivery publication; do
 { echo 'whenever sqlerror exit failure rollback'; echo 'alter session set container=FREEPDB1;'; cat "scripts/$name.sql"; } | docker exec -i "$oracle" sqlplus -s -L / as sysdba >"$dir/$name"
done
clean_node(){ env -i PATH="$PATH" HOME="$HOME" node --env-file="$dir/ads.env" "$@"; }
clean_node tests/ledger.mjs
start_ads(){
 env -i PATH="$PATH" HOME="$HOME" PP_SERVICE=ads PP_REPORT_BACKOFF="${PP_REPORT_BACKOFF:-1}" PP_ADS_HINT_CACHE="${PP_ADS_HINT_CACHE:-1}" node "${node_flags[@]}" --env-file="$dir/ads.env" dist/apps/api/main.js >>"$dir/ads.log" 2>&1 & ads=$!
 curl -fs --retry 12 --retry-connrefused --retry-delay 1 http://127.0.0.1:4321/api/health >/dev/null
}
start_ads
env -i PATH="$PATH" HOME="$HOME" PP_SERVICE=stream node "${node_flags[@]}" --env-file="$dir/stream.env" dist/apps/api/main.js >"$dir/stream.log" 2>&1 & stream=$!
env -i HOME="$HOME" PATH="$PATH" PP_PROOF=1 PP_HUB_TRACE_STREAM="$trace_demo" PP_TEMPO="$tempo" java -jar apps/hub/target/media-hub-0.1.0.jar >"$dir/hub.log" 2>&1 & hub=$!
curl -fs --retry 12 --retry-connrefused --retry-delay 1 http://127.0.0.1:4322/api/health >/dev/null
for _ in {1..30}; do grep -q 'Started Hub in' "$dir/hub.log" && break; sleep 1; done
grep -q 'Started Hub in' "$dir/hub.log"
if [[ ${PP_MEASURE:-0} == 1 ]]; then
  bash infra/observability/verify.sh --cycle >"$dir/monitor.log" 2>&1 & monitor=$!
  monitor_phase READY
fi
if [[ $trace_demo == 1 ]]; then
  node tests/collector.mjs "$dir" >"$dir/collector.log" 2>&1 & collector=$!
  for _ in {1..50}; do [[ -f $dir/collector.ready ]] && break; kill -0 "$collector"; sleep 0.1; done
  test -f "$dir/collector.ready"
fi
if [[ $tempo == 1 || ${PP_MEASURE:-0} == 1 || $trace_demo == 1 ]]; then
  env -i PATH="$PATH" HOME="$HOME" PP_TRACE_DEMO="$trace_demo" PP_TEMPO_SOCKET="$tempo_socket" PP_TEMPO="$tempo" node --env-file="$dir/stream.env" tests/trace-live.mjs "$dir" --100
fi
if [[ $trace_demo == 1 ]]; then
  node tests/trace-retry.mjs "$dir"
  kill -TERM "$collector"
  wait "$collector"
  collector=
  node tests/collector-off.mjs "$dir"
fi
node --import tsx --test tests/hls.mjs
clean_node --env-file="$dir/stream.env" tests/ness-seed.mjs
node tests/ness-navigation.mjs
node tests/rolls.mjs
node tests/ness-hls.mjs --lost-ack
clean_node tests/ness-report.mjs 6
clean_node tests/ness-events.mjs
if [[ $tempo == 1 ]]; then env -i PATH="$PATH" HOME="$HOME" PP_TEMPO_SOCKET="$tempo_socket" PP_TEMPO=1 node --env-file="$dir/stream.env" infra/tempo/outbox.mjs "$dir"; fi
stop "$ads"; ads=
if [[ -n ${monitor:-} ]]; then node tests/decision-sample.mjs down "$dir"; fi
node tests/ness-hls.mjs --offline
if [[ -n ${monitor:-} ]]; then monitor_phase DOWN; fi
clean_node tests/ness-interruption.mjs
start_ads
if [[ -n ${monitor:-} ]]; then node tests/decision-sample.mjs up "$dir"; fi
node tests/ness-hls.mjs
clean_node tests/plsql.mjs >"$dir/plsql.txt"
clean_node tests/ness-balance.mjs
clean_node tests/ness-report.mjs 11
if [[ ${PP_MEASURE:-0} == 1 ]]; then
  wait "$monitor"
  monitor=
  grep -E '^(READY|DOWN|RECOVERED|Grafana)' "$dir/monitor.log"
fi
if [[ ${PP_FAST:-0} == 1 ]]; then
  [[ -z $(ss -lntH sport = :18921) ]] || exit 1
  node tests/dash.mjs
  bash infra/fast/prepare.sh
  node infra/fast/server.mjs >"$dir/tv.log" 2>&1 & tv=$!
  curl -fs --retry 10 --retry-connrefused --retry-delay 1 http://127.0.0.1:18921/guide >/dev/null
  kill -0 "$tv"
  node infra/fast/e2e.mjs
  clean_node tests/ness-report.mjs 13
  source infra/fast/recover.sh
  echo 'PP TV http://127.0.0.1:18921/'
fi
# The cost probe creates 21 released pre-roll holds. Keep it after every ledger assertion.
if [[ ${PP_MEASURE:-0} == 1 ]]; then
  clean_node tests/receipt-cost.mjs
fi
if [[ ${PP_SHOWCASE:-0} == 1 ]]; then
  node tests/demo-ui.mjs
  clean_node tests/showcase-english.mjs
  node infra/fast/language-browser.mjs
  clean_node tests/demo-campaign.mjs "$dir"
  node scripts/showcase-monitor.mjs --once
  echo 'Showcase checks passed'
  if [[ ${1:-} == --show ]]; then
    node scripts/showcase-monitor.mjs & dashboard=$!
    echo 'Ads http://127.0.0.1:4321/ | TV http://127.0.0.1:18921/'
  fi
fi
if [[ ${1:-} == --show ]]; then
  echo 'Open http://127.0.0.1:4322/#lab or http://127.0.0.1:4322/#lab-hls; Ctrl+C to stop.'
  wait "$stream"
fi
