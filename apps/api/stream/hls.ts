import { encodeHls } from "./hls-sandbox.js";
import { adaptiveSegment } from "./hls-adaptive.js";
export {
  createHlsFilm,
  createHlsSpot,
  createAdaptiveHls,
} from "./hls-adaptive.js";
export { signTimeline, verifyTimeline } from "./hls-timeline.js";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Segment = { duration: number; name: string; data: Buffer };
type Position = "pre" | "mid" | "post";
const hash = (data: Buffer) => createHash("sha256").update(data).digest("hex");
const assets = new Map<string, Promise<Segment[]>>();
const segments = new Map<string, Buffer>();
export function getSegment(name: string) {
  return segments.get(name) ?? adaptiveSegment(name);
}

async function encode(input: Buffer, film: boolean) {
  const dir = await mkdtemp(join(tmpdir(), "pp-hls-"));
  try {
    await writeFile(join(dir, "source"), input);
    const out = join(dir, "out");
    await mkdir(out);
    await encodeHls(dir, out, [
      "-t",
      film ? "12" : "10",
      "-map",
      "0:v:0",
      "-an",
      "-vf",
      "fps=24,scale=960:540,setsar=1",
      "-pix_fmt",
      "yuv420p",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "veryfast",
      "-g",
      "48",
      "-sc_threshold",
      "0",
      "-bf",
      "0",
      "-maxrate",
      "2M",
      "-bufsize",
      "2M",
      "-f",
      "hls",
      "-hls_time",
      "2",
      "-hls_playlist_type",
      "vod",
      "part.m3u8",
    ]);
    const playlist = await readFile(join(out, "part.m3u8"), "utf8");
    const parts: Segment[] = [];
    for (const [, seconds, file] of playlist.matchAll(
      /#EXTINF:([\d.]+),\n(part\d+\.ts)\n/g,
    )) {
      const data = await readFile(join(out, file));
      parts.push({ duration: Number(seconds), name: `${hash(data)}.ts`, data });
    }
    if (
      !parts.length ||
      (film && parts.reduce((s, p) => s + p.duration, 0) !== 12)
    )
      throw Error("Invalid HLS");
    return parts;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Single local Stream instance. Pin accepted assets for its lifetime.
let active = 0;
async function prepare(input: Buffer, film = false) {
  if (input.length > 16 * 1024 * 1024) throw Error("Oversized input");
  const key = (film ? "film" : "spot") + hash(input);
  const cached = assets.get(key);
  if (cached) return cached;
  if (active >= 2 || assets.size >= 9) throw Error("Local encoder busy");
  active++;
  const pending = encode(input, film);
  assets.set(key, pending);
  try {
    const parts = await pending;
    for (const p of parts) segments.set(p.name, p.data);
    return parts;
  } catch (error) {
    assets.delete(key);
    throw error;
  } finally {
    active--;
  }
}

export async function createHls(spots: Partial<Record<Position, Buffer>>) {
  const movie = await prepare(await readFile(".local/media/film.webm"), true);
  const lines = [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    "#EXT-X-INDEPENDENT-SEGMENTS",
  ];
  const breaks: { position: Position; start: number; end: number }[] = [];
  let time = 0;
  function append(parts: Segment[], boundary = true) {
    if (boundary && time > 0) lines.push("#EXT-X-DISCONTINUITY");
    for (const p of parts) {
      lines.push(`#EXTINF:${p.duration.toFixed(6)},`, `/hls/${p.name}`);
      time += p.duration;
    }
  }
  async function ad(position: Position) {
    const input = spots[position];
    if (!input) return false;
    const parts = await prepare(input).catch(() => undefined);
    if (!parts) return false;
    const start = time;
    append(parts);
    breaks.push({ position, start, end: time });
    return true;
  }
  await ad("pre");
  append(movie.slice(0, 3));
  const inserted = await ad("mid");
  append(movie.slice(3), inserted);
  await ad("post");
  return { playlist: [...lines, "#EXT-X-ENDLIST", ""].join("\n"), breaks };
}
