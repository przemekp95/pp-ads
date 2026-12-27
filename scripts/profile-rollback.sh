#!/usr/bin/env bash
# Disposable Docker Oracle + host API. No access to existing Compose volumes.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
source scripts/oracle-ram.sh
oracle_admit benchmark scripts/profile-rollback.sh
require_free_port() {
  local listeners
  listeners=$(ss -lntH sport = ":$1")
  [[ -z $listeners ]] || { echo "Port $1 occupied" >&2; exit 1; }
}
require_free_port 1521
require_free_port 4317
[[ -f dist/apps/api/main.js && -f dist/web/index.html ]]
mkdir -p .local
dir=$(mktemp -d .local/profile.XXXXXXXX)
echo "Evidence $dir"
api=
oracle=
stop_api() {
  if [[ -n $api ]]; then
    kill "$api" 2>/dev/null || true
    wait "$api" || true
    api=
  fi
}
cleanup() {
  stop_api
  if [[ -n $oracle ]]; then docker rm -fv "$oracle" >/dev/null; fi
}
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
launch() {
  PP_PROOF=0 PP_SERVICE="$1" PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 PP_PROFILE=local \
    DB_PASS="$DB_PASS" STREAM_PASS="$STREAM_PASS" ISSUER_KEY="$ISSUER_KEY" \
    AUTHOR_TOKEN="$AUTHOR_TOKEN" REVIEWER_TOKEN="$REVIEWER_TOKEN" \
    node dist/apps/api/main.js >"$dir/$2.log" 2>&1 &
  api=$!
}
probe() {
  launch demo "$1"
  curl -fs --retry-all-errors --retry 30 --retry-delay 1 http://127.0.0.1:4317/api/health >/dev/null
  kill -0 "$api"
  node tests/health.mjs
  PP_RATE=2 PP_SECONDS=10 k6 run -q --no-usage-report --summary-export="$dir/$1.json" tests/load/decisions.js >"$dir/$1.k6" 2>&1
  node tests/load/profile.mjs "$dir/$1.json"
  kill -0 "$api"
  stop_api
}
probe before
launch invalid-drill rejected
for _ in {1..10}; do kill -0 "$api" 2>/dev/null || break; sleep 1; done
if kill -0 "$api" 2>/dev/null || wait "$api"; then echo 'Expected rejected profile' >&2; exit 1; fi
api=
grep -q 'Invalid PP_SERVICE' "$dir/rejected.log"
require_free_port 4317
echo 'Invalid PP_SERVICE rejected, restoring demo'
probe after
