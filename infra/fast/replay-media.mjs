import { execFileSync } from "node:child_process";
export function makeReplayMedia(dir) {
  const badges = ["LIVE", "START", "-90 min", "-6 dni"].map(
    (title, i) =>
      "drawtext=text='" +
      title +
      "':fontsize=40:x=26:y=20:fontcolor=white:box=1:boxcolor=black:enable='between(t," +
      i * 6 +
      "," +
      (i * 6 + 5.999) +
      ")'",
  );
  execFileSync("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "testsrc2=s=480x270:r=24:d=24",
    "-an",
    "-vf",
    badges.join(","),
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-threads",
    "2",
    "-g",
    "48",
    "-bf",
    "0",
    "-sc_threshold",
    "0",
    "-f",
    "hls",
    "-hls_time",
    "2",
    "-hls_playlist_type",
    "vod",
    "-hls_segment_filename",
    dir + "/%d.ts",
    dir + "/source.m3u8",
  ]);
}
