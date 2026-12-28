#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/oracle-ram.sh
source scripts/oracle-integrity.sh
oracle_admit oracle scripts/oracle-rehearsal.sh "$@"
[[ $(stat -f -c %T /dev/shm) == tmpfs ]]
umask 077
[[ $(docker context inspect --format "{{.Endpoints.docker.Host}}") == unix://* ]] && [[ -z ${DOCKER_HOST:-} || $DOCKER_HOST == unix://* ]] || exit 1
image=$(DB_PASS=unused docker compose --env-file /dev/null config --images)
[[ $image == gvenzl/oracle-free:*@sha256:* ]] || exit 1
source_id=
target_id=
dump=$(mktemp /dev/shm/pp-drill.XXXXXXXX)
cleanup(){
  unlink "$dump"
  for id in "$source_id" "$target_id"; do
    if [[ -n $id ]]; then docker rm -fv "$id" >/dev/null; fi
  done
}
trap cleanup EXIT
export APP_USER_PASSWORD
APP_USER_PASSWORD=P$(openssl rand -hex 14)
start(){
  start_ram_oracle "$1" "$image" "$ORACLE_RAM_GIB" -p 127.0.0.1::1521 \
    -e ORACLE_RANDOM_PASSWORD=yes -e APP_USER=PP_DRILL -e APP_USER_PASSWORD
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
start source_id
ready "$source_id"
token=$(test_db "$source_id" seed)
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
prepare_drill(){
  local id=$1
  docker exec "$id" mkdir -m 700 /opt/oracle/oradata/drill
  admin "$id" "create directory DRILL_DIR as '/opt/oracle/oradata/drill';
grant read, write on directory DRILL_DIR to PP_DRILL;"
}
prepare_drill "$source_id"
admin "$source_id" 'alter table PP_DRILL.impressions add drill_note varchar2(32);'
pump "$source_id" expdp
# Hold only one Oracle reservation. Keep Data Pump files off the disk layer.
digest=$(drill_export "$source_id" "$dump") || {
  echo 'Data Pump export integrity failure' >&2
  exit 1
}
docker rm -fv "$source_id" >/dev/null
source_id=
start target_id
ready "$target_id"
test_db "$target_id" empty
prepare_drill "$target_id"
drill_import "$target_id" "$dump" "$digest" || {
  echo 'Data Pump integrity check or import failed' >&2
  exit 1
}
test_db "$target_id" verify "$token"
echo "import_and_checks_seconds=$SECONDS"
