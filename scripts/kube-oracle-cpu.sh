#!/usr/bin/env bash
# Only inside the disposable 8-vCPU K3s guest. Keep the two-CPU quota.
set -euo pipefail
umask 077
[[ ${PP_DISPOSABLE:-} == pp-hpa && $(hostname -s) == pp-hpa && $(id -un) == lab ]]
[[ $(cat /sys/devices/system/cpu/online) == 0-7 ]]
k=(sudo -n k3s kubectl --request-timeout=8s -n pp-d15)
[[ $("${k[@]}" get nodes -o name) == node/pp-hpa ]]
read -r uid container <<< "$("${k[@]}" get pod pp-demo -o jsonpath='{.metadata.uid}{" "}{.status.containerStatuses[0].containerID}')"
[[ $uid =~ ^[0-9a-f-]{36}$ && $container =~ ^containerd://[0-9a-f]{64}$ ]]
root=/sys/fs/cgroup/kubepods.slice/kubepods-burstable.slice
dir=$root/kubepods-burstable-pod${uid//-/_}.slice/cri-containerd-${container#containerd://}.scope
state=.oracle-affinity
validate() {
  local pid
  pid=$(pgrep -x ora_lgwr_free)
  [[ $pid =~ ^[0-9]+$ ]]
  grep -Fxq "0::${dir#/sys/fs/cgroup}" "/proc/$pid/cgroup"
  [[ $(cat "$dir/cpu.max") == '200000 100000' && $(cat "$dir/../cpuset.cpus.effective") == 0-7 ]]
}
check() {
  validate
  [[ $(cat "$dir/cpuset.cpus.effective") == "$1" ]]
  echo "Oracle effective CPUs $1"
}
set_mask() {
  validate
  echo "$1" | sudo -n tee "$dir/cpuset.cpus" >/dev/null
  check "$1"
}
# A populated cgroup may reject an empty mask. Restore the original effective
# CPU set explicitly. Destroy the guest to restore the inherited configuration.
restore() {
  [[ $(cat "$state") == "$container" ]]
  set_mask 0-7
  rm -- "$state"
}
case ${1:-} in
  apply)
    check 0-7
    (set -C; echo "$container" >"$state")
    trap restore EXIT
    set_mask 6-7
    trap - EXIT
    ;;
  check) check 6-7 ;;
  revert) restore ;;
  *) exit 2 ;;
esac
