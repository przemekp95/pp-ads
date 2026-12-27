#!/usr/bin/env bash
# Build the archived revisions, not the working directory. No Oracle lease here.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
mkdir -p .local
out=$(mktemp -d "$PWD/.local/services.XXXXXXXX")
echo "Evidence $out"
src=$(mktemp -d)
trap 'rm -rf "$src"' EXIT
npm run media
sha256sum --status -c .local/media/SHA256SUMS
build() (
  rev=$(git rev-parse --verify "$1^{commit}")
  shift
  dest="$src/$rev"
  mkdir "$dest"
  git archive "$rev" | tar -x -C "$dest"
  mkdir -p "$dest/.local/media"
  cp -R .local/media/{SHA256SUMS,film.webm,spot.webm,cover.jpg,dash} "$dest/.local/media/"
  cd "$dest"
  sha256sum --status -c .local/media/SHA256SUMS
  ./.codex/check-toolchain npm
  npm ci --no-fund --no-audit --ignore-scripts
  npm run build
  for slot in "$@"; do
    role=${slot#*/}
    dir="$out/${slot%/*}"
    mkdir -p "$dir"
    bash scripts/package-service.sh "$role" "$dir"
    printf '%s %s\n' "$slot" "$rev" >>"$out/revisions"
  done
)
build ab4ee9493740ad5c520c0c493426e08d7e5af5e3 previous/ads
build 72014098ca4ba41cc55877bb86dd6054f42b304a previous/stream
build HEAD current/ads current/stream
cd "$out"
sha256sum {previous,current}/{ads,stream}.tar.gz | tee SHA256SUMS
cat revisions
