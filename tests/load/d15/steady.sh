#!/usr/bin/env bash
# Entirely disposable local fixture. No external Docker contexts or existing DB.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
[[ ${PP_STEADY:-} == dual-local && $# -ge 3 && -n ${PP_STEADY_IMAGE:-} ]]
[[ ${DOCKER_HOST:-unix:///var/run/docker.sock} == unix://* ]]
[[ $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]]
build=dist
if [[ ${PP_STEADY_BUILD:-local} == steady ]]; then
  build=.local/steady-dist
else
  [[ ${PP_STEADY_BUILD:-local} == local ]]
fi
[[ -f "$build/apps/api/main.js" && ! -e $1 && ! -L $1 ]]
[[ $2 == 500 || $2 == 550 || $2 == 600 ]]
[[ $3 =~ ^(0|10|60|900|3600)$ ]]
[[ $3 != 0 || $2 == 500 ]]
[[ ${PP_NESS_IO:-default} =~ ^(direct|default)$ ]]
d=tests/load/d15
[[ ${PP_GROUP_CONFIRM:-0} =~ ^[01]$ ]]
[[ ${PP_POOL_TEST:-0} =~ ^[01]$ ]]
PP_POOL_COUNT=${PP_POOL_COUNT:-8}
[[ $PP_POOL_COUNT =~ ^(8|16|32)$ ]]
duration=$3
pool_fixture() {
  local cap=10000000000
  if (( duration >= 900 )); then cap=20000000000; fi
  { echo "define pool_count=$PP_POOL_COUNT"; sed "s/10000000000/$cap/g" "$d/$1.sql"; } | sql
}
# 24 GiB for disposable files plus the original 5 GiB process budget.
# Keep at least 8 GiB headroom. Never silently fall back to disk.
awk '/^MemAvailable:/ { ok=($2 >= 37*1024*1024) } END { exit !ok }' /proc/meminfo || {
  echo "Oracle tmpfs requires 37 GiB available memory" >&2
  exit 1
}
net=pp-steady500-ram
ids=()
cleanup() {
  for id in "${ids[@]}"; do docker stop -t 15 "$id" >/dev/null || echo "Check $id" >&2; done
  docker network rm "$network" >/dev/null
  if [[ -n ${db:-} ]]; then
    for _ in {1..60}; do
      docker inspect "$db" >/dev/null 2>&1 || break
      sleep 1
    done
  fi
}
network=$(docker network create --subnet "${PP_STEADY_SUBNET:-10.221.63.0/28}" "$net")
trap cleanup EXIT
export APP_USER_PASSWORD DB_PASS STREAM_PASS ISSUER_KEY
DB_PASS=S$(openssl rand -hex 14)
APP_USER_PASSWORD=$DB_PASS
STREAM_PASS=S$(openssl rand -hex 14)
ISSUER_KEY=$(openssl rand -hex 32)
image=gvenzl/oracle-free:23-slim-faststart
db=$(docker run --pull never --rm -d --name "$net-db" --network "$net" --network-alias pp-oracle --tmpfs /opt/oracle/oradata:rw,size=24g,uid=54321,gid=54321,mode=0770 \
  --cpus=3 --memory=29g --memory-swap=29g -e APP_USER=PP_DEMO -e APP_USER_PASSWORD \
  -e ORACLE_RANDOM_PASSWORD=yes --entrypoint sh "$image" -ec '
    for i in $(seq 1 120); do
      if test -f /opt/oracle/oradata/.seeded; then exec container-entrypoint.sh; fi
      sleep 1
    done
    exit 1')
ids+=("$db")
docker exec "$db" sh -ec '
  grep -q " /opt/oracle/oradata tmpfs " /proc/mounts
  test "$(cat /sys/fs/cgroup/memory.swap.max)" = 0
'
# The tmpfs hides the prebuilt FREE files. Stream them directly from
# the read-only local image, with no intermediate archive or disk volume.
docker run --pull never --rm --network none --log-driver none --read-only --entrypoint tar "$image" \
  -C /opt/oracle/oradata -cf - FREE | docker exec -i "$db" tar -C /opt/oracle/oradata -xf -
docker exec "$db" touch /opt/oracle/oradata/.seeded
for _ in {1..120}; do
  docker exec "$db" healthcheck.sh >/dev/null 2>&1 && break
  docker inspect "$db" >/dev/null || exit 1
  sleep 1
done
docker exec "$db" healthcheck.sh >/dev/null
sql() { docker exec -i "$db" sqlplus -s -L / as sysdba; }
if [[ ${PP_NESS_IO:-} == direct ]]; then
  sql <<'SQL'
whenever sqlerror exit failure
alter system set filesystemio_options='SETALL' scope=spfile;
shutdown immediate
startup
show parameter filesystemio_options
SQL
  docker exec "$db" healthcheck.sh >/dev/null
fi
printf 'STREAM_PASS=%s\n' "$STREAM_PASS" | bash scripts/stream-bootstrap.sh | sql >/dev/null
sql < "$d/steady-space.sql"
launch() {
  local id
  id=$(docker run --pull never --rm -d --name "$net-$1" --network "$net" --cpus=2 \
    -p "127.0.0.1:$3:$4" -e "$5" -e ISSUER_KEY -e PP_DB_CONNECT=pp-oracle:1521/FREEPDB1 \
    -e PP_BIND_POD=1 -e PP_PROFILE=local -e PP_SERVICE="$2" -e PP_ADS_HINT_CACHE=1 -e PP_REPORT_BACKOFF=1 \
    -e PP_POOL_COUNT="$PP_POOL_COUNT" -e PP_POOL_TEST="${PP_POOL_TEST:-0}" -e PP_GROUP_CONFIRM="${PP_GROUP_CONFIRM:-0}" -e PP_PROOF=1 -v "$PWD/$build:/app/dist:ro" --entrypoint node "$PP_STEADY_IMAGE" dist/apps/api/main.js)
  ids=("$id" "${ids[@]}")
  curl -fs --retry-all-errors --retry 30 --retry-delay 1 -H "Host: 127.0.0.1:$4" "http://127.0.0.1:$3/api/health" >/dev/null
}
launch ads ads 24321 4321 DB_PASS
launch second ads 34321 4321 DB_PASS
launch stream stream 24322 4322 STREAM_PASS
if [[ ${PP_POOL_TEST:-0} == 1 ]]; then pool_fixture pool-seed; else sql < "$d/steady-seed.sql"; fi
unset DB_PASS STREAM_PASS ISSUER_KEY APP_USER_PASSWORD
rc=0
sampler=
if [[ ${PP_POOL_TEST:-0} == 1 && $3 -ge 60 ]]; then
  docker inspect -f '{{.Name}} {{.Config.Hostname}}' "$net-ads" "$net-second" >"$1.hosts"
  sed "s/numtodsinterval(62/numtodsinterval($((duration+2))/" "$d/pool-waits.sql" | sql >"$1.waits" &
  sampler=$!
fi
PP_STEADY_TMPFS=1 python3 -B "$d/steady.py" "$@" || rc=$?
if [[ -n ${sampler:-} ]]; then wait "$sampler" || rc=1; fi
if [[ -f $1/k6.json ]]; then
  sql < "$d/guard-plan.sql" || rc=1
  for plan in settlement-plan receipt-plan; do
    { echo 'alter session set container=FREEPDB1;'; cat "$d/$plan.sql"; } | sql || rc=1
  done
  for _ in {1..30}; do
    held=$(sql <<'SQL'
whenever sqlerror exit failure
set pages 0 feedback off
alter session set container=FREEPDB1;
select (select count(*) from pp_demo.ad_hold where state='held') +
 (select count(*) from pp_demo.ad_outbox where status in ('pending','processing','retry')) from dual;
SQL
)
    [[ $held =~ ^[[:space:]]*0[[:space:]]*$ ]] && break
    sleep 5
  done
  sql < "$d/event-audit.sql" || rc=1
  if [[ ${PP_POOL_TEST:-0} == 1 ]]; then pool_fixture pool-audit || rc=1; fi
  sql < "$d/steady-rates.sql" >"$1/rates.txt" || rc=1
  if [[ $rc == 0 ]]; then touch "$1/passed"; fi
else
  rc=1
fi
exit "$rc"
