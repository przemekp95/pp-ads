#!/usr/bin/env bash
# Synthetic silent demo only. All positions are functions of playback time.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
out=.local/media
mkdir -p "$out"
if [[ -f $out/SHA256SUMS ]] && sha256sum --status -c "$out/SHA256SUMS"; then
  exit 0
fi
tmp=$(mktemp -d "$out/.render.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

render() {
  local name=$1 seconds=$2 title=$3 bg=$4 filters=$5
  ffmpeg -nostdin -loglevel error -f lavfi -i "color=c=$bg:s=960x540:r=24:d=$seconds" \
    -vf "$filters" -an -c:v libvpx-vp9 -deadline realtime -cpu-used 6 -threads 3 \
    -pix_fmt yuv420p -g 48 -crf 28 -b:v 0 -fflags +bitexact \
    -metadata title="$title" -metadata comment="Synthetic / scripts/media.sh" "$tmp/$name.webm"
}

# Draw concentric orbits and satellites with distinct angular velocities.
film="drawtext=font='DejaVu Sans':text='●':fontsize=128:fontcolor=0xff975e:x=660-tw/2:y=270-th/2"
for r in 100 160 216; do
  angle="t*50/$r+$r"
  film+=",drawtext=font='DejaVu Sans':text='○':fontsize=$((r*26/10)):fontcolor=0x284660:x=660-tw/2:y=270-th/2"
  film+=",drawtext=font='DejaVu Sans':text='●':fontsize=29:fontcolor=0x75eddf:x=660-tw/2+$r*cos($angle):y=270-th/2+$r*sin($angle)"
done
film+=",drawtext=font='DejaVu Sans':text='PP   /   STREAM':fontsize=18:fontcolor=0x75eddf:x=65:y=174"
film+=",drawtext=font='DejaVu Sans':text='Orbita':fontsize=98:fontcolor=white:x=60:y=218"
film+=",drawbox=x=66:y=350:w=300:h=3:c=0x284660:t=fill"
film+=",drawtext=font='DejaVu Sans':text='●':fontsize=13:fontcolor=white:x=60+t*300/90:y=346"
render film 90 Orbita 0x091427 "$film"

spot="drawtext=font='DejaVu Sans':text='●':fontsize=860:fontcolor=0x5740d3:x=465+72*cos(t):y=-150+48*sin(t)"
spot+=",drawtext=font='DejaVu Sans':text='○':fontsize=500:fontcolor=0xc4ff72:x=562+92*sin(t):y=22"
spot+=",drawtext=font='DejaVu Sans':text='REKLAMA   /   01':fontsize=18:fontcolor=0xc4ff72:x=66:y=80"
spot+=",drawtext=font='DejaVu Sans':text='PP Solutions':fontsize=76:fontcolor=white:x=62:y=214"
spot+=",drawtext=font='DejaVu Sans':text='Technologia dla wideo':fontsize=29:fontcolor=white:x=66:y=314"
spot+=",drawtext=font='DejaVu Sans':text='●':fontsize=22:fontcolor=0xc4ff72:x=60+82*t:y=450"
render spot 10 'PP Solutions' 0x241858 "$spot"

mkdir -p "$out/dash"
ffmpeg -nostdin -loglevel error -i "$tmp/film.webm" -c copy -f dash \
  -dash_segment_type mp4 -seg_duration 2 -init_seg_name init.m4s \
  -media_seg_name '$Number$.m4s' "$tmp/film.mpd"
mv "$tmp/"*.m4s "$tmp/film.mpd" "$out/dash/"
mv "$tmp/"*.webm "$out/"
sha256sum scripts/media.sh "$out/film.webm" "$out/spot.webm" "$out/dash/"{film.mpd,init.m4s,{1..45}.m4s} > "$tmp/SHA256SUMS"
mv "$tmp/SHA256SUMS" "$out/"
