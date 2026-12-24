#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
timeout 24 bash infra/ffplayout/run.sh "$work/output" || test "$?" = 124
playlist=$(find "$work/output" -name stream.m3u8 -print -quit)
test -s "$playlist"
grep -q '^#EXT-X-PROGRAM-DATE-TIME:' "$playlist"
cp "$playlist" "$work/output/public/live/recording.m3u8"
echo "#EXT-X-ENDLIST" >> "$work/output/public/live/recording.m3u8"
# Sample the top-left background. Orbita is dark blue and the spot is violet.
ffmpeg -v error -xerror -i "$work/output/public/live/recording.m3u8" -t 18 \
  -vf 'fps=1,crop=16:16:0:0,scale=1:1,format=rgb24' -f rawvideo -an - |
  python3 -c '
import sys
pixels = sys.stdin.buffer.read()
blue = list(pixels[2::3])
print("Blue channel at 1 Hz", blue)
assert len(blue) == 18
assert 25 < blue[2] < 55 and blue[9] > 70 and 25 < blue[15] < 55
'
