#!/usr/bin/env bash
# Ubuntu 26.04 x86-64. Start with a new output directory every time.
set -euo pipefail
umask 077
cd "$(dirname "$0")/../.."
: "${FFPLAYOUT:?set FFPLAYOUT to the server binary}"
echo "ae81c2a02de523f031ca9fb7f215da6020d1d8e3063d1ffbc482763cc925bd4d  $FFPLAYOUT" | sha256sum -c -
for clip in film spot; do
  awk -v file=".local/media/$clip.webm" '$2 == file { print $1 "  " file }' .local/media/SHA256SUMS | sha256sum -c -
done
mkdir "${1:?new output directory required}"
box=(bwrap --unshare-all --die-with-parent --clearenv --setenv TZ UTC
  --setenv PATH /usr/bin --ro-bind /usr /usr --symlink usr/lib /lib
  --symlink usr/lib64 /lib64 --symlink usr/bin /bin --dev /dev --proc /proc
  --tmpfs /tmp --bind "$(realpath "$1")" /work --chdir /work
  --ro-bind "$FFPLAYOUT" /engine
  --ro-bind "$PWD/.local/media/film.webm" /media/film.webm
  --ro-bind "$PWD/.local/media/spot.webm" /media/spot.webm
  /engine --db /work/local.db --log-to-console)
# Listing channels applies upstream migrations without starting a server.
"${box[@]}" --list-channels
python3 infra/ffplayout/playlist.py "$1"
exec "${box[@]}" --channel 1 --foreground --start now --output hls
