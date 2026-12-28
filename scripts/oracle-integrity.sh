# shellcheck shell=bash
# Source from oracle-rehearsal.sh. All failures must propagate even when
# called inside a conditional or command substitution (errexit disabled).
drill_container_hash() {
  local line
  line=$(docker exec "$1" sh -c 'test -s /opt/oracle/oradata/drill/drill.dmp && sha256sum < /opt/oracle/oradata/drill/drill.dmp') || return 1
  [[ $line =~ ^([0-9a-f]{64})[[:blank:]]+-$ ]] || return 1
  printf '%s\n' "${BASH_REMATCH[1]}"
}

drill_verify_staged() {
  local line
  [[ -f $1 && ! -L $1 && -s $1 && $2 =~ ^[0-9a-f]{64}$ ]] || return 1
  line=$(sha256sum <"$1") || return 1
  [[ $line == "$2  -" ]]
}

drill_export() {
  local expected
  expected=$(drill_container_hash "$1") || return 1
  docker exec "$1" cat /opt/oracle/oradata/drill/drill.dmp >"$2" || return 1
  drill_verify_staged "$2" "$expected" || return 1
  printf '%s\n' "$expected"
}

drill_import() {
  local actual
  drill_verify_staged "$2" "$3" || return 1
  docker exec -i "$1" sh -c 'cat > /opt/oracle/oradata/drill/drill.dmp' <"$2" || return 1
  actual=$(drill_container_hash "$1") || return 1
  [[ $actual == "$3" ]] || return 1
  printf 'drill_integrity=verified sha256=%s\n' "$actual"
  SECONDS=0
  pump "$1" impdp
}
