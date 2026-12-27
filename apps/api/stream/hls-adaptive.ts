import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { encodeHls } from "./hls-sandbox.js";

type Position = "pre" | "mid" | "post";
type Part = { init: string; chunks: string[] };
type Section = { parts: Part[]; start: number; count: number; label: string };
const profiles = [
  { size: "640x360", rate: 600 },
  { size: "960x540", rate: 1200 },
];
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const files = new Map<string, Buffer>();
export function adaptiveSegment(name: string) {
  return files.get(name);
}
function store(data: Buffer | string, ext: string, target = files) {
  const bytes = Buffer.from(data);
  const name = `${hash(bytes)}.${ext}`;
  target.set(name, bytes);
  return (ext === "m4s" ? "/hls/" : "/cmaf/") + name;
}

async function encode(input: Buffer, film: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "pp-adaptive-"));
  try {
    await writeFile(join(dir, "source"), input);
    const parts: Part[] = [];
    const staged = new Map<string, Buffer>();
    const seconds = film ? 12 : 10;
    for (const { size, rate } of profiles) {
      const out = join(dir, size);
      await mkdir(out);
      await encodeHls(dir, out, [
        "-f",
        "lavfi",
        "-i",
        `sine=r=48000:f=${film ? 330 : 660}:d=${seconds}`,
        "-t",
        String(seconds),
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        "-map_metadata",
        "-1",
        "-vf",
        `fps=24,scale=${size},setsar=1`,
        "-pix_fmt",
        "yuv420p",
        "-c:v",
        "libx264",
        "-profile:v",
        "high",
        "-level:v",
        "3.1",
        "-threads:v",
        "2",
        "-preset",
        "veryfast",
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
        "-maxrate",
        rate + "k",
        "-bufsize",
        rate + "k",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-ar",
        "48000",
        "-f",
        "hls",
        "-hls_time",
        "2",
        "-hls_playlist_type",
        "vod",
        "-hls_segment_type",
        "fmp4",
        "-hls_segment_options",
        "movflags=+cmaf",
        "part.m3u8",
      ]);
      const playlist = await readFile(join(out, "part.m3u8"), "utf8");
      const names = Array.from(
        playlist.matchAll(/^#EXTINF:2\.000000,\n(part\d+\.m4s)$/gm),
        (m) => m[1],
      );
      if (
        names.length !== seconds / 2 ||
        !playlist.includes("#EXT-X-TARGETDURATION:2\n") ||
        !playlist.includes('#EXT-X-MAP:URI="init.mp4"') ||
        !playlist.endsWith("#EXT-X-ENDLIST\n")
      )
        throw Error("Invalid fMP4");
      const init = store(await readFile(join(out, "init.mp4")), "mp4", staged);
      const chunks = [];
      for (const name of names)
        chunks.push(store(await readFile(join(out, name)), "m4s", staged));
      parts.push({ init, chunks });
    }
    for (const [name, data] of staged) files.set(name, data);
    return parts;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const assets = new Map<string, Promise<Part[]>>();
let active = 0;
async function prepare(input: Buffer, film = false) {
  if (!input.length || input.length > 16 * 1024 * 1024)
    throw Error("Invalid input");
  const key = (film ? "film" : "spot") + hash(input);
  const previous = assets.get(key);
  if (previous) return previous;
  if (active >= 2 || assets.size >= 9) throw Error("Local encoder busy");
  const job = encode(input, film);
  assets.set(key, job);
  active++;
  try {
    return await job;
  } catch (error) {
    assets.delete(key);
    throw error;
  } finally {
    active--;
  }
}
const film = async () =>
  prepare(await readFile(".local/media/film.webm"), true);

function playlist(sections: Section[], variant?: number) {
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-PLAYLIST-TYPE:VOD",
  ];
  for (const [index, { parts, start, count, label }] of sections.entries()) {
    if (index) lines.push("#EXT-X-DISCONTINUITY");
    const part = variant === undefined ? undefined : parts[variant];
    if (part) lines.push(`#EXT-X-MAP:URI="${part.init}"`);
    for (let i = start; i < start + count; i++) {
      // Each WebVTT segment starts at its source fragment's presentation time.
      const cue = `WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:${i * 180000}\n\n00:00:00.000 --> 00:00:02.000\n${label}\n\n`;
      lines.push(
        "#EXTINF:2.000000,",
        part ? part.chunks[i] : store(cue, "vtt"),
      );
    }
  }
  return store([...lines, "#EXT-X-ENDLIST", ""].join("\n"), "m3u8");
}

function master(sections: Section[]) {
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:7",
    "#EXT-X-INDEPENDENT-SEGMENTS",
    `#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Polski",LANGUAGE="pl",AUTOSELECT=YES,DEFAULT=NO,URI="${playlist(sections)}"`,
  ];
  for (const [i, { size, rate }] of profiles.entries()) {
    lines.push(
      `#EXT-X-STREAM-INF:BANDWIDTH=${(rate + 160) * 1000},RESOLUTION=${size},FRAME-RATE=24.000,CODECS="avc1.64001f,mp4a.40.2",SUBTITLES="subs"`,
      playlist(sections, i),
    );
  }
  return [...lines, ""].join("\n");
}
const creative = (parts: Part[]) => ({
  parts,
  start: 0,
  count: 5,
  label: "Reklama",
});
export async function createHlsSpot(input: Buffer) {
  return master([creative(await prepare(input))]);
}
export async function createHlsFilm() {
  return master([{ parts: await film(), start: 0, count: 6, label: "Orbita" }]);
}

export async function createAdaptiveHls(
  spots: Partial<Record<Position, Buffer>>,
) {
  const parts = await film();
  const sections: Section[] = [];
  const breaks: { position: Position; start: number; end: number }[] = [];
  async function ad(position: Position, offset: number) {
    const input = spots[position];
    if (!input) return false;
    const ready = await prepare(input).catch(() => undefined);
    if (!ready) return false;
    const start = offset + breaks.length * 10;
    sections.push(creative(ready));
    breaks.push({ position, start, end: start + 10 });
    return true;
  }
  await ad("pre", 0);
  const content = { parts, start: 0, count: 3, label: "Orbita" };
  sections.push(content);
  if (await ad("mid", 6)) sections.push({ ...content, start: 3 });
  else content.count = 6;
  await ad("post", 12);
  return { playlist: master(sections), breaks };
}
