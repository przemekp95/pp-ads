# Source from the repository root with errexit and pipefail enabled.
# Inherited gate descriptors stay open through the caller's EXIT trap.
oracle_lock_held() {
  local fd
  for fd in /proc/$$/fd/*; do
    if [[ $fd -ef $HOME/.cache/pp-oracle-$1.lock ]] &&
       grep -Eq "^lock:.*FLOCK +ADVISORY +$2 " "/proc/$$/fdinfo/${fd##*/}"; then
      return 0
    fi
  done
  return 1
}

oracle_admit() {
  local mode=$1 script=$2 gate=$HOME/.local/bin/pp-oracle-gate
  shift 2
  if oracle_lock_held benchmark WRITE; then
    mode=benchmark
  elif [[ -x $gate ]]; then
    if [[ $mode == oracle ]] && oracle_lock_held benchmark READ &&
       { oracle_lock_held ram-0 WRITE || oracle_lock_held ram-1 WRITE; }; then
      ORACLE_RAM_GIB=${PP_ORACLE_RESERVED_GIB:?}
      return
    fi
    [[ -z ${PP_ORACLE_ADMIT_PID:-} || $PP_ORACLE_ADMIT_PID != $$ ]] || return 75
    export PP_ORACLE_ADMIT_PID=$$
    exec "$gate" "$mode" bash "$script" "$@"
  elif [[ $(hostname) == przemekp95-NucBox-EVO-X2 ]]; then
    echo 'Missing pp-oracle-gate' >&2
    return 75
  fi
  # Standalone guests and exclusively reserved benchmarks.
  ORACLE_RAM_GIB=$(awk '/^MemAvailable:/ {if ($2>=37*1024*1024) print 29; else if ($2>=7*1024*1024) print 9}' /proc/meminfo)
  [[ -n $ORACLE_RAM_GIB ]] || return 75
}

# Assign the ID in the caller before seeding, so its trap also owns failed starts.
start_ram_oracle() {
  local -n result=$1
  local image=$2 memory=$3 data
  shift 3
  case $memory in 29) data=24;; 9) data=6;; *) return 75;; esac
  [[ ${DOCKER_HOST:-unix:///var/run/docker.sock} == unix://* ]] || return 1
  [[ $(docker context inspect --format '{{.Endpoints.docker.Host}}') == unix://* ]] || return 1
  result=$(docker run --pull=never -d --log-driver none --name "pp-test-ram-$$-$RANDOM" \
    --tmpfs "/opt/oracle/oradata:rw,size=${data}g,uid=54321,gid=54321,mode=0770" \
    --memory="${memory}g" --memory-swap="${memory}g" --entrypoint sh "$@" "$image" -ec '
      for i in $(seq 1 150); do
        if test -f /opt/oracle/oradata/.seeded; then exec container-entrypoint.sh; fi
        sleep 1
      done
      exit 1') || return 1
  [[ $result =~ ^[a-f0-9]{64}$ ]] || return 1
  docker exec "$result" sh -ec '
    grep -q " /opt/oracle/oradata tmpfs " /proc/mounts
    test "$(cat /sys/fs/cgroup/memory.swap.max)" = 0
  ' || return 1
  docker run --pull=never --rm --network none --log-driver none --read-only --entrypoint tar "$image" \
    -C /opt/oracle/oradata -cf - FREE |
    docker exec -i "$result" tar -C /opt/oracle/oradata -xf - || return 1
  docker exec "$result" touch /opt/oracle/oradata/.seeded
}
