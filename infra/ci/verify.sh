#!/bin/sh
set -eu
umask 077
step=checkout
report=ci-report.txt
trap 'rc=$?; printf "step=%s\nexit=%s\n" "$step" "$rc" >> "$report"; exit "$rc"' EXIT
sha=$(git rev-parse HEAD)
printf 'sha=%s\n' "$sha" > "$report"
step=toolchain
./.codex/check-toolchain npm
printf 'node=%s\nnpm=%s\n' "$(node --version)" "$(npm --version)" >> "$report"
step=install
npm ci
step=verify
./.codex/verify
