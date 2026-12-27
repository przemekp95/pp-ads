#!/usr/bin/env bash
# Run only trusted, locally built service pairs. Keep package installs outside the lease.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mode=()
if [[ ${1:-} == --continuity ]]; then
  mode=(--continuity)
  shift
fi
out=$(realpath "${1:?expected output of service-artifacts.sh}")
[[ $out == "$PWD"/.local/services.* && ${out##*/} =~ ^services\.[a-zA-Z0-9]{8}$ ]]
if [[ $# == 1 ]]; then
  (cd "$out"
   sha256sum {previous,current}/{ads,stream}.tar.gz | diff -u SHA256SUMS -
   cat revisions
  )
  # No ancestor node_modules from the checkout can mask a missing dependency.
  runtime=$(mktemp -d /tmp/pp-services.XXXXXXXX)
  trap 'rm -rf "$runtime"' EXIT
  for role in ads stream; do
    for version in previous current; do
      dir="$runtime/$version/$role"
      mkdir -p "$dir"
      tar -xzf "$out/$version/$role.tar.gz" -C "$dir"
      (cd "$dir"; npm ci --omit=dev --ignore-scripts --no-fund --no-audit)
    done
    if diff -qr "$runtime/"{previous,current}"/$role/dist/apps/api/$role" >/dev/null; then
      echo "Identical $role implementation" >&2
      exit 1
    else
      [[ $? == 1 ]] || exit 1
    fi
  done
  bash scripts/acceptance-services.sh "${mode[@]}" "$out" "$runtime"
  exit
fi
source scripts/oracle-ram.sh
oracle_admit oracle scripts/acceptance-services.sh "${mode[@]}" "$@"
for port in 1521 4321 4322; do
  listeners=$(ss -lntH sport = ":$port")
  [[ -z $listeners ]] || { echo "Busy port $port" >&2; exit 1; }
done
oracle=
trap 'if [[ -n $oracle ]]; then docker rm -fv "$oracle" >/dev/null; fi' EXIT
trap 'exit 130' INT TERM
DB_PASS=P$(openssl rand -hex 14)
STREAM_PASS=S$(openssl rand -hex 14)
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
export DB_PASS STREAM_PASS
node tests/acceptance-services.mjs "$2" "${mode[@]}" | tee "$(mktemp "$out/run.XXXXXXXX")"
