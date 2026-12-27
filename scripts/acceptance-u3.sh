#!/usr/bin/env bash
# Disposable Docker Oracle + host API. No access to existing Compose volumes.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
source scripts/oracle-ram.sh
oracle_admit oracle scripts/acceptance-u3.sh
require_free_port() {
  local listeners
  listeners=$(ss -lntH sport = ":$1")
  [[ -z $listeners ]] || { echo "Port $1 occupied" >&2; exit 1; }
}
require_free_port 1521
require_free_port 4318
npm run media
sha256sum --status -c .local/media/SHA256SUMS
npm run build
mkdir -p .local
dir=$(mktemp -d .local/u3-run.XXXXXXXX)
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
export PP_PROOF=1 PP_SERVICE=demo PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1 PP_PROFILE=local
export DB_PASS STREAM_PASS ISSUER_KEY AUTHOR_TOKEN REVIEWER_TOKEN
node dist/apps/api/main.js >"$dir/api.log" 2>&1 &
api=$!
curl -fs --retry-all-errors --retry 30 --retry-delay 1 http://127.0.0.1:4318/api/health >/dev/null
kill -0 "$api"
ss -lntpH sport = :4318 | grep -F "pid=$api," >/dev/null
{
  git rev-parse HEAD
  git status --porcelain --untracked-files=normal
  sha256sum .local/media/{spot,film}.webm dist/apps/api/main.js dist/web/index.html
  node tests/acceptance-u3.mjs
} | tee "$dir/evidence.txt"
