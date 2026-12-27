#!/usr/bin/env bash
# Disposable Docker Oracle + host API. No access to existing Compose volumes.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
source scripts/oracle-ram.sh
oracle_admit oracle scripts/acceptance-u5.sh
require_free_port() {
  local listeners
  listeners=$(ss -lntH sport = ":$1")
  [[ -z $listeners ]] || { echo "Port $1 occupied" >&2; exit 1; }
}
require_free_port 1521
require_free_port 4321
require_free_port 4322
sha256sum --status -c .local/media/SHA256SUMS
mkdir -p .local
dir=$(mktemp -d .local/u5.XXXXXXXX)
echo "Evidence $dir"
api=
stream=
oracle=
stop_api() {
  if [[ -n $api ]]; then
    kill "$api" 2>/dev/null || true
    wait "$api" || true
    api=
  fi
}
stop_stream() {
  if [[ -n $stream ]]; then
    kill "$stream" 2>/dev/null || true
    wait "$stream" || true
    stream=
  fi
}
cleanup() {
  stop_api
  stop_stream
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
export PP_PROOF=1 PP_ALLOW_SYNTHETIC_PLAYER=1 PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 PP_PROFILE=local
export DB_PASS STREAM_PASS ISSUER_KEY AUTHOR_TOKEN REVIEWER_TOKEN
REPORT_SIGNING_KEY=$(openssl rand -hex 32)
export REPORT_SIGNING_KEY
start_ads() {
  env -u STREAM_PASS PP_SERVICE=ads node dist/apps/api/main.js >>"$dir/ads.log" 2>&1 &
  api=$!
  curl -fs --retry-all-errors --retry 20 --retry-delay 1 http://127.0.0.1:4321/api/health >/dev/null
  ss -lntpH sport = :4321 | grep -F "pid=$api," >/dev/null
  echo "Ads $api"
}
start_stream() {
  env -u DB_PASS -u AUTHOR_TOKEN -u REVIEWER_TOKEN -u REPORT_SIGNING_KEY PP_SERVICE=stream node dist/apps/api/main.js >>"$dir/stream.log" 2>&1 &
  stream=$!
  curl -fs --retry-all-errors --retry 20 --retry-delay 1 http://127.0.0.1:4322/api/health >/dev/null
  ss -lntpH sport = :4322 | grep -F "pid=$stream," >/dev/null
  echo "Stream $stream"
}
{
  git rev-parse HEAD
  find dist/apps/api dist/packages/contracts dist/web -type f -print0 | sort -z | xargs -0 sha256sum >"$dir/artifacts.sha256"
  sha256sum "$dir/artifacts.sha256" tests/u5-{browser,ledger}.mjs scripts/acceptance-u5.sh
  sha256sum .local/media/{spot,film}.webm dist/apps/api/main.js dist/web/index.html
  start_ads
  start_stream
  node tests/u5-browser.mjs "$dir" empty
  stop_api
  node tests/u5-browser.mjs "$dir" offline
  start_ads
  node tests/u5-browser.mjs "$dir" before
  node tests/u5-ledger.mjs "$dir" before
  stop_api
  stop_stream
  start=$SECONDS
  docker exec -i "$oracle" sqlplus -s -L / as sysdba <<'SQL'
whenever sqlerror exit failure rollback
select to_char(startup_time,'YYYY-MM-DD HH24:MI:SS') from v$instance;
shutdown immediate
startup
select to_char(startup_time,'YYYY-MM-DD HH24:MI:SS') from v$instance;
alter session set container=FREEPDB1;
delete from PP_DEMO.ad_report;
commit;
exit success
SQL
  docker exec "$oracle" healthcheck.sh
  start_ads
  start_stream
  node tests/u5-ledger.mjs "$dir" after
  node tests/u5-browser.mjs "$dir" after
  elapsed=$((SECONDS-start))
  (( elapsed <= 900 ))
  sha256sum --status -c "$dir/artifacts.sha256"
  echo "Recovered in $elapsed seconds"
} > >(tee "$dir/evidence.txt")
