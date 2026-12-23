#!/usr/bin/env bash
# Use only the disposable Ness stack and its own cleanup trap.
set -euo pipefail
cd "$(dirname "$0")/../../.."
umask 077
mkdir -p .local
exec 9>>.local/pp-ness-ci-18093.lock
flock -n 9 || { echo "Ness busy" >&2; exit 1; }
out=$(mktemp -d .local/soak.XXXXXX)
echo "$out"
PP_MEASURE=0 bash scripts/ness.sh --show >"$out/ness.log" 2>&1 &
owner=$!
cleanup(){
  kill -TERM "$owner" 2>/dev/null || true
  wait "$owner" || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
for _ in {1..125}; do
  grep -q '^Open http://127.0.0.1:4322/' "$out/ness.log" && break
  kill -0 "$owner" || exit 1
  sleep 1
done
grep -q '^Open http://127.0.0.1:4322/' "$out/ness.log"
dir=$(awk '/^Evidence /{print $2}' "$out/ness.log")
bash tests/load/d15/decide.sh "$dir" >"$out/decisions.log"
timeout 145s node tests/load/d15/soak.mjs "$dir" | tee "$out/qoe.jsonl"
