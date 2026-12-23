#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(docker context inspect --format "{{.Endpoints.docker.Host}}") == unix://* ]] && [[ -z ${DOCKER_HOST:-} || $DOCKER_HOST == unix://* ]] || exit 1
image=$(DB_PASS=unused docker compose --env-file /dev/null config --images)
[[ $image == gvenzl/oracle-free:*@sha256:* ]] || exit 1
source_id=
target_id=
cleanup(){
  for id in "$source_id" "$target_id"; do
    if [[ -n $id ]]; then docker rm -fv "$id" >/dev/null; fi
  done
}
trap cleanup EXIT
export APP_USER_PASSWORD
APP_USER_PASSWORD=P$(openssl rand -hex 14)
start(){
  docker run --pull=never -d --log-driver none -p 127.0.0.1::1521 -e ORACLE_RANDOM_PASSWORD=yes -e APP_USER=PP_DRILL -e APP_USER_PASSWORD "$image"
}
ready(){
  for ((i=0;i<100;i++)); do
    if docker exec "$1" healthcheck.sh >/dev/null 2>&1; then return; fi
    sleep 2
  done
  echo 'Oracle startup timeout' >&2
  return 1
}
test_db(){
  local addr
  addr=$(docker port "$1" 1521/tcp)
  [[ $addr == 127.0.0.1:* ]]
  node --import tsx tests/oracle-rehearsal.mjs "$2" "${addr##*:}" "${3:-}"
}
source_id=$(start)
target_id=$(start)
ready "$source_id"
token=$(test_db "$source_id" seed)
ready "$target_id"
test_db "$target_id" empty
admin(){
  docker exec -i "$1" sqlplus -s -L / as sysdba <<SQL
whenever sqlerror exit failure
whenever oserror exit failure
alter session set container=FREEPDB1;
$2
exit
SQL
}
pump(){
  printf '%s\n' "$APP_USER_PASSWORD" |
    docker exec -i -e TWO_TASK=localhost:1521/FREEPDB1 "$1" "$2" PP_DRILL directory=DRILL_DIR dumpfile=drill.dmp logfile="$2.log" tables=CAMPAIGN,IMPRESSIONS 2>&1 |
    awk '/ORA-|UDE-|LRM-|successfully completed/ {print}'
}
for id in "$source_id" "$target_id"; do
  docker exec "$id" mkdir -m 700 /tmp/drill
  admin "$id" "create directory DRILL_DIR as '/tmp/drill';
grant read, write on directory DRILL_DIR to PP_DRILL;"
done
admin "$source_id" 'alter table PP_DRILL.impressions add drill_note varchar2(32);'
pump "$source_id" expdp
docker exec "$source_id" cat /tmp/drill/drill.dmp |
  docker exec -i "$target_id" sh -c 'cat > /tmp/drill/drill.dmp'
docker rm -fv "$source_id" >/dev/null
source_id=
SECONDS=0
pump "$target_id" impdp
test_db "$target_id" verify "$token"
echo "import_and_checks_seconds=$SECONDS"
