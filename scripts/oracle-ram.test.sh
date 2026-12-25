#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/oracle-ram.sh
# A refused mount check or failed seed must never release the startup barrier.
calls=$(mktemp)
trap 'unlink "$calls"' EXIT
docker(){
  echo "$*" >>"$calls"
  case "$1" in
    context) echo unix:///var/run/docker.sock;;
    run) if [[ " $* " == *" --read-only "* ]]; then
           [[ $failure != tar ]] || return 1
           printf data
         else printf '%064d\n' 1; fi;;
    exec) if [[ $2 == -i ]]; then cat >/dev/null; else [[ $failure != mount ]]; fi;;
  esac
}
for failure in mount tar none; do
  : >"$calls"
  if (set -e; start_ram_oracle id demo 9 -p 127.0.0.1::1521); then rc=0; else rc=$?; fi
  grep -q -- '--tmpfs /opt/oracle/oradata:rw,size=6g' "$calls"
  grep -q -- '--memory=9g --memory-swap=9g' "$calls"
  if [[ $failure == none ]]; then
    [[ $rc == 0 ]]
    grep -q 'touch /opt/oracle/oradata/.seeded' "$calls"
    grep -q -- '--read-only' "$calls"
  else
    [[ $rc != 0 ]]
    ! grep -q 'touch /opt/oracle/oradata/.seeded' "$calls" || exit 1
  fi
done
