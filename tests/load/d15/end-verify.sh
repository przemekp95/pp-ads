#!/usr/bin/env bash
# Run in the disposable copy, before stopping Ness. All raw evidence stays private.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../../.."
dir=${1:?Ness evidence directory}
[[ $dir =~ ^\.local/ness\.[a-zA-Z0-9]{6}$ ]]
grep -Fxq "Evidence $dir" ness.log
grep -q '^Open http://127.0.0.1:4322/' ness.log
test -s receipt.log
test -s "$dir/ads.env"
status=0
python3 -B tests/load/d15/endurance.py . >measurements.json || status=1
env -i HOME="$HOME" PATH="$PATH" node --env-file="$dir/ads.env" tests/load/d15/end-check.mjs measurements.json >oracle.jsonl || status=1
if (( status )); then
  echo 'Check measurements, process exit codes and Oracle reconciliation' >&2
  exit 1
fi
echo 'Verified both generators, HLS and Oracle'
