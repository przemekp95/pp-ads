import { execFile } from "node:child_process";

type Result = { ok: boolean; reason: string; durationMs?: number };
const invalid = { ok: false, reason: "INVALID_MEDIA" };
const unavailable = { ok: false, reason: "PROBE_UNAVAILABLE" };
let active = 0;

// The synthetic encoder writes an EBML header and a finite 8-byte Segment size.
const header = Buffer.from(
  "1a45dfa39f4286810142f7810142f2810442f381084282847765626d42878102428581021853806701",
  "hex",
);

const args = [
  "--unshare-all",
  "--unshare-user",
  "--disable-userns",
  "--die-with-parent",
  "--new-session",
  "--ro-bind",
  "/usr/lib",
  "/usr/lib",
  "--ro-bind",
  "/usr/lib64",
  "/usr/lib64",
  "--symlink",
  "usr/lib",
  "/lib",
  "--symlink",
  "usr/lib64",
  "/lib64",
  "--ro-bind",
  "/usr/bin/ffprobe",
  "/ffprobe",
  "--ro-bind",
  "/usr/bin/prlimit",
  "/prlimit",
  "--remount-ro",
  "/",
  "/prlimit",
  "--as=805306368",
  "--cpu=4",
  "--nofile=32",
  "--core=0",
  "--fsize=0",
  "/ffprobe",
  "-v",
  "error",
  "-threads",
  "1",
  "-protocol_whitelist",
  "pipe",
  "-f",
  "matroska",
  "-count_frames",
  "-show_entries",
  "format=duration:stream=codec_name,width,height,avg_frame_rate,nb_read_frames",
  "-of",
  "json",
  "pipe:0",
];

function inspect(output: string): Result {
  const { streams, format } = JSON.parse(output);
  const video = streams?.[0];
  const seconds = Number(format?.duration);
  if (
    streams?.length !== 1 ||
    video?.codec_name !== "vp9" ||
    video.avg_frame_rate !== "24/1" ||
    !(
      video.width > 0 &&
      video.width <= 1920 &&
      video.height > 0 &&
      video.height <= 1080
    ) ||
    !(seconds > 0 && seconds <= 120) ||
    Math.abs(Number(video.nb_read_frames) - seconds * 24) > 0.02 ||
    !Number.isInteger(Number(video.nb_read_frames))
  )
    return invalid;
  return { ok: true, reason: "OK", durationMs: Math.round(seconds * 1000) };
}

export async function probe(data: Buffer): Promise<Result> {
  if (
    data.length < 48 ||
    data.length > 16 * 1024 * 1024 ||
    !data.subarray(0, header.length).equals(header) ||
    data.readBigUInt64BE(40) !== (1n << 56n) + BigInt(data.length - 48)
  )
    return invalid;
  if (active >= 2) return unavailable;
  active++;
  try {
    return await new Promise<Result>((resolve) => {
      const child = execFile(
        "/usr/bin/bwrap",
        args,
        {
          env: { LC_ALL: "C" },
          timeout: 8000,
          killSignal: "SIGKILL",
          maxBuffer: 16384,
        },
        (error, out, err) => {
          if (error) {
            resolve(
              error.code === 1 &&
                !error.killed &&
                err.includes("pipe:0: Invalid data found")
                ? invalid
                : unavailable,
            );
            return;
          }
          try {
            resolve(err ? invalid : inspect(out));
          } catch {
            resolve(unavailable);
          }
        },
      );
      // A rejected stream may close stdin before the parent finishes writing.
      child.stdin?.on("error", () => {}).end(data);
    });
  } catch {
    return unavailable;
  } finally {
    active--;
  }
}
