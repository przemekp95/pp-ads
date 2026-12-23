#!/usr/bin/env bash
# Fresh synthetic demo. Never reuse an existing Oracle instance or port.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
for port in 1521 4321 4322 18093; do
  if [[ -n $(ss -lntH sport = ":$port") ]]; then echo "Busy port $port" >&2; exit 1; fi
done
mkdir -p .local
dir=$(mktemp -d .local/ness.XXXXXX)
echo "Evidence $dir"
stop() { if [[ -n $1 ]]; then kill -TERM "$1" 2>/dev/null || true; wait "$1" || true; fi; }
cleanup(){
  stop "${ads:-}"; stop "${stream:-}"; stop "${hub:-}"
  if [[ -n ${oracle:-} ]]; then docker rm -fv "$oracle" >/dev/null; fi
  rm -f "$dir"/*.env
}
trap cleanup EXIT
trap 'exit 130' INT TERM
for name in ads stream; do
 printf 'PP_PROFILE=local\nPP_PROOF=1\nPP_DB_CONNECT=127.0.0.1:1521/FREEPDB1\n' >"$dir/$name.env"
done
printf 'ISSUER_KEY=%s\n' "$(openssl rand -hex 32)" | tee -a "$dir/ads.env" >>"$dir/stream.env"
printf 'DB_PASS=D%s\n' "$(openssl rand -hex 14)" >>"$dir/ads.env"
printf 'STREAM_PASS=S%s\n' "$(openssl rand -hex 14)" >>"$dir/stream.env"
for key in AUTHOR_TOKEN REVIEWER_TOKEN;do echo "$key=$(openssl rand -hex 32)" >>"$dir/ads.env"; done
echo "MEDIA_ADMIN_TOKEN=$(openssl rand -hex 32)" >>"$dir/stream.env"
sed -n 's/^DB_PASS=/APP_USER_PASSWORD=/p' "$dir/ads.env" >"$dir/docker.env"
oracle=$(docker run -d --pull never --env-file "$dir/docker.env" -e APP_USER=PP_DEMO -e ORACLE_RANDOM_PASSWORD=yes -p 127.0.0.1:1521:1521 "$(awk '/image:/{print $2}' compose.yaml)")
for _ in {1..120}; do docker exec "$oracle" healthcheck.sh >/dev/null 2>&1 && break; sleep 1; done
docker exec "$oracle" healthcheck.sh
grep ^STREAM_PASS "$dir/stream.env" | bash scripts/stream-bootstrap.sh | docker exec -i "$oracle" sqlplus -s -L / as sysdba >"$dir/bootstrap"
for name in media-library ingest webhook editorial delivery publication; do
 { echo 'whenever sqlerror exit failure rollback'; echo 'alter session set container=FREEPDB1;'; cat "scripts/$name.sql"; } | docker exec -i "$oracle" sqlplus -s -L / as sysdba >"$dir/$name"
done
clean_node(){ env -i PATH="$PATH" HOME="$HOME" node --env-file="$dir/ads.env" "$@"; }
clean_node tests/ledger.mjs
start_ads(){
 env -i PATH="$PATH" HOME="$HOME" PP_SERVICE=ads node --env-file="$dir/ads.env" dist/apps/api/main.js >>"$dir/ads.log" 2>&1 & ads=$!
 curl -fs --retry 12 --retry-connrefused --retry-delay 1 http://127.0.0.1:4321/api/health >/dev/null
}
start_ads
env -i PATH="$PATH" HOME="$HOME" PP_SERVICE=stream node --env-file="$dir/stream.env" dist/apps/api/main.js >"$dir/stream.log" 2>&1 & stream=$!
java -jar apps/hub/target/media-hub-0.1.0.jar >"$dir/hub.log" 2>&1 & hub=$!
curl -fs --retry 12 --retry-connrefused --retry-delay 1 http://127.0.0.1:4322/api/health >/dev/null
for _ in {1..30}; do grep -q 'Started Hub in' "$dir/hub.log" && break; sleep 1; done
grep -q 'Started Hub in' "$dir/hub.log"
clean_node --env-file="$dir/stream.env" tests/ness-seed.mjs
node tests/rolls.mjs
node tests/ness-hls.mjs
stop "$ads"; ads=
node tests/ness-hls.mjs --offline
clean_node tests/ness-interruption.mjs
start_ads
node tests/ness-hls.mjs
clean_node tests/plsql.mjs >"$dir/plsql.txt"
clean_node tests/ness-balance.mjs
if [[ ${PP_MEASURE:-0} == 1 ]]; then
  clean_node tests/receipt-cost.mjs
  bash infra/observability/verify.sh 4321 4322 18093
fi
if [[ ${1:-} == --show ]]; then
  echo 'Open http://127.0.0.1:4322/#rolls or http://127.0.0.1:4322/#hls; Ctrl+C to stop.'
  wait "$stream"
fi
