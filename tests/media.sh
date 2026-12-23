#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/media.sh
check_video() {
  local file=".local/media/$1.webm"
  local info
  info=$(ffprobe -v error -count_frames -show_entries stream=codec_name,width,height,r_frame_rate,pix_fmt,nb_read_frames:format=duration:format_tags=title,comment -of default=nw=1 "$file")
  echo "$info"
  for field in codec_name=vp9 width=960 height=540 r_frame_rate=24/1 pix_fmt=yuv420p "nb_read_frames=$((24*$2))" "duration=$2.000000" "TAG:title=$3" "TAG:COMMENT=Synthetic / scripts/media.sh"; do
    grep -Fxq "$field" <<< "$info"
  done
}
check_video film 90 Orbita
check_video spot 10 'PP Solutions'
before=$(stat -c '%i %y' .local/media/*.webm)
bash scripts/media.sh
[[ "$before" == "$(stat -c '%i %y' .local/media/*.webm)" ]]
sha256sum -c .local/media/SHA256SUMS
