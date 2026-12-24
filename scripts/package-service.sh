#!/usr/bin/env bash
# Package the verified build, never the entire workspace.
set -euo pipefail
umask 077
service=${1:?expected ads, stream or hub}
out=${2:?expected existing empty destination}
[[ -d $out ]] || exit 1
case "$service" in
  hub) test ! -e "$out/hub.jar"; cp apps/hub/target/media-hub-0.1.0.jar "$out/hub.jar"; exit ;;
  ads) assets=(.local/media/spot.webm) ;;
  stream) assets=(.local/media/film.webm .local/media/cover.jpg .local/media/dash/{film.mpd,init.m4s,{1..45}.m4s} dist/web) ;;
  *) exit 2 ;;
esac
test ! -e "$out/$service.tar.gz"
tmp=$(mktemp -d .local/package.XXXXXX)
trap 'rm -f "$tmp/start.sh" "$tmp/archive"; rmdir "$tmp"' EXIT
# shellcheck disable=SC2016
printf '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\nexport PP_SERVICE=%s PP_PROFILE=local\nexec node dist/apps/api/main.js\n' "$service" >"$tmp/start.sh"
chmod 700 "$tmp/start.sh"
compiled=()
while IFS= read -r -d '' source; do compiled+=("dist/${source%.ts}.js"); done < <(find apps/api packages/contracts -type f -name '*.ts' -print0)
tar -czf "$tmp/archive" package.json package-lock.json "${compiled[@]}" "${assets[@]}" -C "$tmp" start.sh
mv "$tmp/archive" "$out/$service.tar.gz"
