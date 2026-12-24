#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
bash scripts/media.sh
mkdir -p .local/pp-tv
for item in film spot; do
 ffmpeg -y -nostdin -loglevel error -i ".local/media/$item.webm" -an -c:v libx264 -threads 3 -profile:v main -level 3.1 -preset veryfast -pix_fmt yuv420p -g 48 -sc_threshold 0 -f hls -hls_time 2 -hls_playlist_type vod ".local/pp-tv/$item.m3u8"
done
test "$(grep -c EXTINF .local/pp-tv/film.m3u8)" = 45
test "$(grep -c EXTINF .local/pp-tv/spot.m3u8)" = 5
sha256sum .local/media/{film,spot}.webm > .local/pp-tv/assets.sha256
