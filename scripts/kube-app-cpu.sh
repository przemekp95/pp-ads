#!/usr/bin/env bash
set -euo pipefail
[[ $(hostname -s) = pp-hpa && $(id -un) = lab && $(cat /sys/devices/system/cpu/online) = 0-7 && ${PP_DISPOSABLE:-} = pp-hpa ]]
k=(sudo -n k3s kubectl --request-timeout=8s -n pp-d15)
[[ $("${k[@]}" get nodes -o name) = node/pp-hpa ]]
mapfile -t pods < <("${k[@]}" get pods -o name|grep -E '^pod/pp-(ads|stream)-[0-9a-z]+-[0-9a-z]+$')
[[ ${#pods[@]} = 4 ]]
for p in "${pods[@]}"; do
 read -r uid container <<< "$("${k[@]}" get "$p" -o jsonpath='{.metadata.uid}{" "}{.status.containerStatuses[0].containerID}')"
 [[ $uid =~ ^[0-9a-f-]{36}$ && $container =~ ^containerd://[0-9a-f]{64}$ ]]
 dir=/sys/fs/cgroup/kubepods.slice/kubepods-burstable.slice/kubepods-burstable-pod${uid//-/_}.slice/cri-containerd-${container#containerd://}.scope
 case $1 in apply) from=0-7; to=0-5;; revert) from=0-5;to=0-7;; check) from=0-5;to=0-5;; *) exit 2;; esac
 [[ $(cat "$dir/cpuset.cpus.effective") = "$from" ]]
 if [[ $from != "$to" ]];then echo "$to"|sudo -n tee "$dir/cpuset.cpus" >/dev/null;fi
 [[ $(cat "$dir/cpuset.cpus.effective") = "$to" ]]
 echo "$p $to"
done
