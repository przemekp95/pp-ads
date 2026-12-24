#!/usr/bin/env bash
set -euo pipefail
out=$(mktemp -d .local/artifacts.XXXXXX)
for service in ads stream hub; do
  bash scripts/package-service.sh "$service" "$out"
done
test -s "$out/hub.jar"
for service in ads stream; do
  tar -tzf "$out/$service.tar.gz" >"$out/$service.list"
  grep -qx 'dist/apps/api/main.js' "$out/$service.list"
  grep -qx 'start.sh' "$out/$service.list"
  if grep -Eq '(^|/)(\.env|\.git|tests|node_modules)|\.env$' "$out/$service.list"; then exit 1; fi
done
grep -qx '.local/media/film.webm' "$out/stream.list"
grep -qx 'dist/web/index.html' "$out/stream.list"
grep -qx '.local/media/spot.webm' "$out/ads.list"
if grep -Eq 'film.webm|dist/web' "$out/ads.list"; then exit 1; fi
if grep -q 'spot.webm' "$out/stream.list"; then exit 1; fi
echo "$out"
