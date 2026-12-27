#!/usr/bin/env bash
# Synthetic M.1 acceptance only. Never connect to the persistent demo.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/oracle-ram.sh
oracle_admit oracle scripts/media-library-ram.sh "$@"
oracle=
cleanup() {
  if [[ ${oracle:-} =~ ^[a-f0-9]{64}$ ]]; then docker rm -fv "$oracle" >/dev/null; fi
}
trap cleanup EXIT
trap 'exit 130' INT TERM
start_ram_oracle oracle "$(awk '/image:/{print $2}' compose.yaml)" "$ORACLE_RAM_GIB" \
  -e ORACLE_RANDOM_PASSWORD=yes -p 127.0.0.1::1521
for _ in {1..120}; do docker exec "$oracle" healthcheck.sh >/dev/null 2>&1 && break; sleep 1; done
docker exec "$oracle" healthcheck.sh
address=$(docker port "$oracle" 1521/tcp)
[[ $address =~ ^127\.0\.0\.1:[0-9]+$ ]]
password="S$(openssl rand -hex 14)"
printf 'STREAM_PASS=%s\n' "$password" | bash scripts/stream-bootstrap.sh |
  docker exec -i "$oracle" sqlplus -s -L / as sysdba >/dev/null
{
  echo 'whenever sqlerror exit failure rollback'
  echo 'alter session set container=FREEPDB1;'
  cat scripts/media-library.sql
} | docker exec -i "$oracle" sqlplus -s -L / as sysdba
STREAM_PASS="$password" node --import tsx tests/media-library-oracle.ts --ram "$address"
