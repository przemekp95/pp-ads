#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
usage() {
  echo "Usage: npm run showcase [-- --check]"
  echo "Default: leave the local demo running until Ctrl+C. --check: verify and stop."
}
(( $# <= 1 )) || { usage >&2; exit 64; }
case ${1:-} in
  --help) usage; exit 0 ;;
  --check) mode=--check ;;
  '') mode=--show ;;
  *) usage >&2; exit 64 ;;
esac
for tool in node npm docker java ss curl openssl bwrap prlimit ffmpeg ffprobe flock; do
  command -v "$tool" >/dev/null || { echo "Missing $tool (see docs/ness.md)" >&2; exit 1; }
done
mkdir -p .local
exec 9>.local/showcase.lock
flock -n 9 || { echo "Showcase already running" >&2; exit 1; }
for port in 1521 4321 4322 18093 18921; do
  listeners=$(ss -lntH sport = ":$port")
  [[ -z $listeners ]] || { echo "Busy port $port" >&2; exit 1; }
done
./.codex/check-toolchain npm
image=$(awk '/image:/{print $2; exit}' compose.yaml)
socket=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
[[ $socket == unix:///* && ${DOCKER_HOST:-$socket} == "$socket" ]] || {
  echo "A local Docker socket is required" >&2
  exit 1
}
docker image inspect "$image" >/dev/null || { echo "Missing local image: $image" >&2; exit 1; }
log=$(mktemp .local/showcase.XXXXXXXX)
trap 'echo "Preparation failed. See $log" >&2' ERR
echo "Preparing local services. Build log: $log"
for root in . infra/fast; do
  stamp=$root/node_modules/.showcase-lock
  if [[ ! -f $stamp ]] || ! cmp -s "$root/package-lock.json" "$stamp"; then
    npm --prefix "$root" ci --ignore-scripts --no-fund --no-audit --prefer-offline >>"$log" 2>&1
    cp "$root/package-lock.json" "$stamp"
  fi
done
node_modules/.bin/playwright install chromium >>"$log" 2>&1
npm run media >>"$log" 2>&1
npm run build >>"$log" 2>&1
bash scripts/verify-hub.sh >>"$log" 2>&1
test -s apps/hub/target/media-hub-0.1.0.jar
trap - ERR
export PP_FAST=1 PP_SHOWCASE=1 PP_TEMPO=0 PP_MEASURE=0 PP_TRACE_DEMO=0
exec bash scripts/ness.sh "$mode"
