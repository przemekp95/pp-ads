#!/usr/bin/env bash
# Assert the effective kernel state, not just the command exit status.
set -euo pipefail
[[ $(hostname -s) == pp-hpa && $(id -un) == lab ]]
pid=$(pgrep -x ora_lgwr_free)
[[ $pid =~ ^[0-9]+$ ]]
[[ $(cat /sys/block/vda/queue/scheduler) == *'[mq-deadline]'* ]]
[[ $(sudo -n ionice -p "$pid") == 'realtime: prio 4' ]]
grep -q '^0::/kubepods.slice/' "/proc/$pid/cgroup"
grep -q "^$(cat /sys/block/vda/dev) .*wbps=33554432 " /sys/fs/cgroup/system.slice/io.max
