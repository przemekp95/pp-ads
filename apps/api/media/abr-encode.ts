import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ladder, boundaries, checkTiming } from "./abr-profile.js";

async function sandbox(
  dir: string,
  tool: "ffmpeg" | "ffprobe",
  args: string[],
  write = false,
) {
  const result = await promisify(execFile)(
    "/usr/bin/bwrap",
    [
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
      "/usr/bin/prlimit",
      "/prlimit",
      "--ro-bind",
      `/usr/bin/${tool}`,
      "/tool",
      write ? "--bind" : "--ro-bind",
      resolve(dir),
      "/work",
      "--chdir",
      "/work",
      "--remount-ro",
      "/",
      "/prlimit",
      "--as=3221225472",
      "--cpu=240",
      "--nofile=128",
      "--core=0",
      "--fsize=16777216",
      "/tool",
      "-hide_banner",
      "-v",
      write ? "info" : "error",
      "-cpucount",
      "2",
      ...args,
    ],
    {
      env: { LC_ALL: "C" },
      timeout: 180000,
      killSignal: "SIGKILL",
      maxBuffer: 2 ** 20,
    },
  );
  if (!write && result.stderr) throw Error("ABR_DECODE");
  return result;
}

const audio = ["pol", "eng", "pol"];
export async function encode(dir: string, source: Buffer, period?: 0 | 1) {
  const input = join(dir, "input.webm");
  await writeFile(input, source);
  const flags = [
    "-protocol_whitelist",
    "file",
    "-f",
    "matroska",
    "-threads",
    "1",
  ];
  const { stdout } = await sandbox(dir, "ffprobe", [
    ...flags,
    "-show_entries",
    "stream=width,height:format=duration",
    "-of",
    "json",
    "input.webm",
  ]);
  const { streams, format } = JSON.parse(stdout);
  const fullDuration = Math.round(Number(format.duration) * 1000);
  if (period !== undefined && fullDuration !== 8000)
    throw Error("ROTATION_DURATION");
  const durationMs = period === undefined ? fullDuration : 4000;
  if (!(durationMs > 0 && durationMs <= 120000) || streams.length !== 1)
    throw Error("ABR_INPUT");
  const heights = ladder(streams[0].height);
  const version = (await sandbox(dir, "ffmpeg", ["-version"])).stdout.split(
    "\n",
  )[0];
  const { stderr } = await sandbox(
    dir,
    "ffmpeg",
    [
      "-nostdin",
      "-nostats",
      "-xerror",
      ...flags,
      ...(period === 1 ? ["-ss", "4"] : []),
      "-i",
      "input.webm",
      ...audio.flatMap((_, i) => [
        "-f",
        "lavfi",
        "-i",
        `sine=f=${330 + i * 110}:r=48000:d=${durationMs / 1000}`,
      ]),
      ...heights.flatMap((h, i) => [
        "-map",
        "0:v",
        `-filter:v:${i}`,
        `scale=trunc(iw*${h}/ih/2)*2:${h},setsar=1`,
        `-b:v:${i}`,
        ["600k", "1200k", "2400k", "4800k"][i],
      ]),
      ...audio.flatMap((lang, i) => [
        "-map",
        `${i + 1}:a`,
        `-metadata:s:a:${i}`,
        `language=${lang}`,
      ]),
      ...(period !== undefined ? ["-t", "4"] : []),
      "-map_metadata",
      "-1",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-threads:v",
      "2",
      "-pix_fmt",
      "yuv420p",
      "-g",
      "48",
      "-keyint_min",
      "48",
      "-sc_threshold",
      "0",
      "-bf",
      "0",
      "-flags",
      "+cgop",
      "-c:a",
      "aac",
      "-b:a",
      "96k",
      "-ar",
      "48000",
      "-f",
      "dash",
      "-seg_duration",
      "2",
      "-dash_segment_type",
      "mp4",
      "-format_options",
      "movflags=+cmaf",
      "-adaptation_sets",
      `id=0,streams=v ${audio.map((_, i) => `id=${i + 1},streams=${i + heights.length}`).join(" ")}`,
      "-hls_playlist",
      "1",
      "manifest.mpd",
    ],
    true,
  );
  await rm(input);
  const log = stderr
    .split("\n")
    .filter((l) => /^frame=|^\[out#|^\[libx264.*kb\/s:/.test(l))
    .map((l) => l.replace(/ @ 0x[0-9a-f]+/g, ""));
  let boundariesMs: number[] = [];
  const text = (file: string) => readFile(join(dir, file), "utf8");
  const master = await text("master.m3u8");
  const mpd = await text("manifest.mpd");
  if (!mpd.includes('type="static"') || !master.startsWith("#EXTM3U"))
    throw Error("ABR_MANIFEST");
  for (const [i, h] of heights.entries()) {
    const media = await text(`media_${i}.m3u8`);
    const keys = await sandbox(dir, "ffprobe", [
      "-protocol_whitelist",
      "file",
      "-threads",
      "1",
      "-skip_frame",
      "nokey",
      "-select_streams",
      "v",
      "-show_entries",
      "frame=pts_time",
      "-of",
      "json",
      `media_${i}.m3u8`,
    ]);
    boundariesMs = boundaries(
      JSON.parse(keys.stdout).frames.map((f: { pts_time: string }) =>
        Number(f.pts_time),
      ),
      durationMs,
    );
    checkTiming(media, boundariesMs, durationMs);
    const segments = media.split("\n").filter((l) => l.endsWith(".m4s"));
    if (
      !master.includes(`media_${i}.m3u8`) ||
      !mpd.includes(`height="${h}"`) ||
      !media.includes("#EXT-X-ENDLIST") ||
      segments.length !== boundariesMs.length
    )
      throw Error("ABR_MANIFEST_VARIANT");
    for (const j of boundariesMs.keys())
      if (
        segments[j] !== `chunk-stream${i}-${String(j + 1).padStart(5, "0")}.m4s`
      )
        throw Error("ABR_SEGMENT");
  }
  const framesByFormat: Record<string, number[]> = {};
  for (const name of ["master.m3u8", "manifest.mpd"]) {
    const { stdout } = await sandbox(dir, "ffprobe", [
      "-protocol_whitelist",
      "file",
      "-threads",
      "1",
      "-select_streams",
      "v",
      "-show_entries",
      "stream=height,nb_read_frames",
      "-count_frames",
      "-of",
      "json",
      name,
    ]);
    const variants: { height: number; nb_read_frames: string }[] =
      JSON.parse(stdout).streams;
    if (
      variants.length !== heights.length ||
      !heights.every((h) =>
        variants.some(
          (v) =>
            v.height === h &&
            Number(v.nb_read_frames) === Math.round((durationMs * 24) / 1000),
        ),
      )
    )
      throw Error(`ABR_DECODE_${name}`);
    framesByFormat[name] = variants.map((v) => Number(v.nb_read_frames));
  }
  return { version, log, durationMs, heights, boundariesMs, framesByFormat };
}
