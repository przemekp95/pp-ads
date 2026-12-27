#!/usr/bin/env bash
# Disposable Docker Oracle + host API. No access to existing Compose volumes.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
jar=apps/hub/target/media-hub-0.1.0.jar
[[ -f $jar && -f ${PREVIOUS_HUB_JAR:?provide trusted previous Hub JAR} ]]
if cmp -s "$jar" "$PREVIOUS_HUB_JAR"; then echo "Identical JAR" >&2; exit 1; fi
source scripts/oracle-ram.sh
oracle_admit oracle scripts/acceptance-hub.sh
require_free_port() {
  local listeners
  listeners=$(ss -lntH sport = ":$1")
  [[ -z $listeners ]] || { echo "Port $1 occupied" >&2; exit 1; }
}
require_free_port 1521
require_free_port 4321
require_free_port 4322
require_free_port 18093
mkdir -p .local
dir=$(mktemp -d .local/hub-run.XXXXXXXX)
echo "Evidence $dir"
api=
ads=
hub=
oracle=
stop_api() {
  if [[ -n $api ]]; then
    kill "$api" 2>/dev/null || true
    wait "$api" || true
    api=
  fi
}
cleanup() {
  stop_hub
  rm -f "$route" "$route.tmp"
  stop_api
  if [[ -n $ads ]]; then kill "$ads" 2>/dev/null || true; wait "$ads" || true; fi
  if [[ -n $oracle ]]; then docker rm -fv "$oracle" >/dev/null; fi
}
route=$(mktemp .local/hub-XXXXXXXX)
stop_hub() { if [[ -n $hub ]]; then kill "$hub" 2>/dev/null || true; wait "$hub" || true; hub=; fi; }
trap cleanup EXIT
trap 'exit 130' INT TERM
DB_PASS=P$(openssl rand -hex 14)
STREAM_PASS=S$(openssl rand -hex 14)
ISSUER_KEY=$(openssl rand -hex 32)
AUTHOR_TOKEN=$(openssl rand -hex 32)
REVIEWER_TOKEN=$(openssl rand -hex 32)
export APP_USER_PASSWORD="$DB_PASS"
start_ram_oracle oracle "$(awk '/image:/{print $2}' compose.yaml)" "$ORACLE_RAM_GIB" \
  -e APP_USER_PASSWORD -e APP_USER=PP_DEMO -e ORACLE_RANDOM_PASSWORD=yes -p 127.0.0.1:1521:1521
unset APP_USER_PASSWORD
for _ in {1..120}; do
  docker exec "$oracle" healthcheck.sh >/dev/null 2>&1 && break
  sleep 1
done
docker exec "$oracle" healthcheck.sh
printf 'STREAM_PASS=%s\n' "$STREAM_PASS" | bash scripts/stream-bootstrap.sh |
  docker exec -i "$oracle" sqlplus -s -L / as sysdba >/dev/null
export PP_PROOF=1 PP_SERVICE=stream PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 PP_PROFILE=local
export DB_PASS STREAM_PASS ISSUER_KEY AUTHOR_TOKEN REVIEWER_TOKEN
for migration in webhook delivery; do
  { echo 'alter session set container=FREEPDB1;'; cat "scripts/$migration.sql"; } |
    docker exec -i "$oracle" sqlplus -s -L / as sysdba
done
export PP_HUB_ROUTE="$route"
HOOK_RUN=$(openssl rand -hex 16)
HOOK_A_KEY=$(openssl rand -hex 32)
HOOK_B_KEY=$(openssl rand -hex 32)
export HOOK_A_KEY HOOK_B_KEY HOOK_RUN
switch_to() {
  echo "$1" >"$route.tmp"
  mv "$route.tmp" "$route"
  echo "Route $1"
}
start_hub() {
  require_free_port 18093
  env -i PATH="$PATH" HOME="$HOME" java -jar "$1" >>"$dir/hub.log" 2>&1 &
  hub=$!
  curl -fs --retry-all-errors --retry 10 --retry-delay 1 http://127.0.0.1:18093/metrics >/dev/null
  ss -lntpH sport = :18093 | grep -F "pid=$hub," >/dev/null
  echo "Hub $hub"
}
start_api() {
  env -u DB_PASS -u AUTHOR_TOKEN -u REVIEWER_TOKEN node "$@" dist/apps/api/main.js >>"$dir/api.log" 2>&1 &
  api=$!
  curl -fs --retry-all-errors --retry 15 --retry-delay 1 http://127.0.0.1:4322/api/health >/dev/null
  ss -lntpH sport = :4322 | grep -F "pid=$api," >/dev/null
  echo "API $api"
}
{
  git rev-parse HEAD
  sha256sum "$jar"
  env -u STREAM_PASS -u HOOK_A_KEY -u HOOK_B_KEY -u PP_HUB_ROUTE PP_SERVICE=ads node dist/apps/api/main.js >"$dir/ads.log" 2>&1 &
  ads=$!
  curl -fs --retry-all-errors --retry 20 --retry-delay 1 http://127.0.0.1:4321/api/health >/dev/null
  ss -lntpH sport = :4321 | grep -F "pid=$ads," >/dev/null
  echo "Ads $ads"
  start_api --import ./tests/webhook-crash.mjs
  switch_to typescript
  node tests/webhook-wire.mjs
  start_hub "$jar"
  switch_to java
  node tests/webhook-oracle.mjs before
  status=0
  for _ in {1..50}; do kill -0 "$api" 2>/dev/null || break; sleep 0.1; done
  if kill -0 "$api" 2>/dev/null; then exit 1; fi
  wait "$api" || status=$?
  api=
  [[ $status == 86 ]]
  echo "API exited $status after commit"
  start_api
  switch_to typescript
  node tests/webhook-oracle.mjs after
  node tests/hub-restart.mjs retry
  switch_to java
  node tests/hub-restart.mjs dlq
  stop_hub
  node tests/webhook-oracle.mjs outage
  start_hub "$jar"
  node tests/hub-restart.mjs replay
  node --import tsx tests/delivery-oracle.mjs
  stop_hub
  node tests/hub-restart.mjs offline
  switch_to typescript
  sha256sum "$PREVIOUS_HUB_JAR"
  start_hub "$PREVIOUS_HUB_JAR"
  for source in A B; do
    curl -fs --json "@apps/hub/src/test/resources/$source-input.json" "http://127.0.0.1:18093/v1/preview/$source/pp" >"$dir/$source.json"
    node -e 'const fs=require("node:fs"); const read=p=>JSON.parse(fs.readFileSync(p,"utf8")); require("node:assert/strict").deepEqual(read(process.argv[1]),read(process.argv[2]))' "$dir/$source.json" "apps/hub/src/test/resources/$source-expected.json"
  done
  node tests/hub-restart.mjs rollback
  start_pid=$api
  stop_hub
  start_hub "$jar"
  switch_to java
  node tests/hub-restart.mjs sent 2>"$dir/resumed.stderr"
  if grep -Fq delivery_policy_fallback "$dir/resumed.stderr"; then exit 1; fi
  curl -fs http://127.0.0.1:18093/metrics | grep -Fx 'pp_http_requests_total{service="hub",status="2xx"} 2'
  node tests/hub-restart.mjs check
  ss -lntpH sport = :4322 | grep -F "pid=$start_pid," >/dev/null
  ss -lntpH sport = :4321 | grep -F "pid=$ads," >/dev/null
  for port in 4321 4322; do curl -fs "http://127.0.0.1:$port/api/health" >/dev/null; done
  echo "Hub recovery OK, Ads $ads Stream $start_pid healthy"
} > >(tee "$dir/evidence.txt")
