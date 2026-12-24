#!/usr/bin/env bash
# Run as lab in the disposable PP Ads VM. No changes on the hypervisor.
set -euo pipefail
export LC_ALL=C
[[ $(id -un) == lab && $(hostname -s) == pp-hpa ]] || exit 2
sudo -n true
cd "$(dirname "$0")"
umask 077
state=.pp-io-state
boot=$(cat /proc/sys/kernel/random/boot_id)
writer(){
  grep -Fq "pod${uid//-/_}.slice/" "/proc/$pid/cgroup" &&
    [[ $(cat "/proc/$pid/comm") == ora_lgwr_free ]]
}
scheduler=/sys/block/vda/queue/scheduler
dev=$(cat /sys/block/vda/dev)
limit=/sys/fs/cgroup/system.slice/io.max
[[ $dev =~ ^[0-9]+:[0-9]+$ && -f $limit ]] || exit 2
current(){ awk -v d="$dev" '$1==d {for(i=2;i<=NF;i++) if($i~/^wbps=/) print $i}' "$limit"; }
priority(){ sudo -n ionice -p "$pid"; }
set_limit(){ echo "$dev wbps=$1" | sudo -n tee "$limit" >/dev/null; }
set_scheduler(){ echo "$1" | sudo -n tee "$scheduler" >/dev/null; }
rollback(){
  local failed=0 value
  if writer 2>/dev/null; then
    value=$(priority) || failed=1
    if [[ $value == 'realtime: prio 4' ]]; then
      sudo -n ionice -c 0 -p "$pid" || failed=1
    fi
  fi
  value=$(current) || failed=1
  if [[ $value == wbps=33554432 ]]; then set_limit max || failed=1; fi
  value=$(cat "$scheduler") || failed=1
  if [[ $value == *'[mq-deadline]'* ]]; then set_scheduler none || failed=1; fi
  if (( failed == 0 )); then rm -f "$state"; else return 1; fi
}
case ${1:-} in
  apply)
    k=(sudo -n k3s kubectl --request-timeout=8s -n pp-d15)
    [[ $("${k[@]}" get nodes -o name) == node/pp-hpa ]] || exit 2
    uid=$("${k[@]}" get pod pp-demo -o jsonpath='{.metadata.uid}')
    pid=$(pgrep -x ora_lgwr_free)
    [[ $uid =~ ^[0-9a-f-]{36}$ && $pid =~ ^[0-9]+$ ]] || exit 2
    writer
    value=$(current)
    [[ -z $value || $value == wbps=max ]]
    [[ $(cat "$scheduler") == *'[none]'* && $(cat "$scheduler") == *mq-deadline* ]]
    [[ $(priority) == 'none: prio 0' ]]
    (set -C; echo "$boot $uid $pid" >"$state")
    trap rollback EXIT
    set_scheduler mq-deadline
    set_limit 33554432
    writer
    sudo -n ionice -c 1 -n 4 -p "$pid"
    bash io-check.sh
    trap - EXIT
    priority
    ;;
  revert)
    read -r saved uid pid <"$state"
    [[ $saved == "$boot" && $uid =~ ^[0-9a-f-]{36}$ && $pid =~ ^[0-9]+$ ]]
    rollback
    ;;
  *) exit 2 ;;
esac
cat "$scheduler" "$limit"
