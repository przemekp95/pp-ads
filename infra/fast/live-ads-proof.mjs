import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { compileBreaks } from "./breaks.mjs";
import { encodeCue, decodeCue } from "./scte.mjs";
import { createLedger } from "./live-ads.mjs";

mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/live-ads-");
console.log(dir);
const run = (bin, args) =>
  execFileSync(bin, args, {
    cwd: dir,
    timeout: 15000,
    maxBuffer: 8 * 1024 * 1024,
  });
const ffmpeg = (...args) =>
  run("ffmpeg", [
    "-nostdin",
    "-v",
    "error",
    "-xerror",
    "-threads",
    "1",
    "-filter_threads",
    "1",
    ...args,
  ]);
const sources = {
  program: { color: "blue", rgb: [0, 0, 255], hz: 330 },
  "decision-return": { color: "yellow", rgb: [255, 255, 0], hz: 880 },
  "decision-partial": { color: "red", rgb: [255, 0, 0], hz: 660 },
  slate: { color: "gray", rgb: [128, 128, 128], hz: 220 },
};
// A two-second boundary intersects every other AAC frame. Use a single
// 48 kHz sample grid, compensating the encoder's 1024-sample priming.
function encode({ kind, id }, i) {
  const { color, hz } = sources[kind === "ad" ? id : kind];
  const sample = (n) => Math.round((n * 96000) / 1024) * 1024;
  const length = sample(i + 1) - sample(i) - 1024;
  const shift = sample(i) + 1024 - i * 96000;
  ffmpeg(
    "-f",
    "lavfi",
    "-i",
    `color=${color}:s=320x180:r=24:d=2,drawtext=text=${kind}-${i}:fontcolor=white:fontsize=24:x=80*t:y=80`,
    "-f",
    "lavfi",
    "-i",
    `sine=f=${hz}:r=48000:d=2`,
    "-af",
    `atrim=end_sample=${length},asetpts=PTS-STARTPTS+${shift}`,
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-threads",
    "1",
    "-g",
    "48",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    "-ac",
    "1",
    "-ar",
    "48000",
    "-output_ts_offset",
    String(1 + 2 * i),
    "-mpegts_flags",
    "+initial_discontinuity",
    "-muxdelay",
    "0",
    "-f",
    "mpegts",
    `${i}.ts`,
  );
}

const epoch = Date.UTC(2026, 0, 1);
const ledger = createLedger();
const timeline = [];
const markerBySegment = new Map();
const ranges = new Map();
const breaks = [];
function program() {
  const startMs = epoch + timeline.length * 2000;
  timeline.push({
    kind: "program",
    id: "studio",
    startMs,
    endMs: startMs + 2000,
  });
}
program();
for (const [id, durationMs, expected] of [
  ["partial", 4000, "ad ad slate"],
  ["outage", null, "slate slate slate"],
  ["return", 6000, "ad ad ad"],
  ["overlong", 8000, "slate slate slate"],
]) {
  const startMs = epoch + timeline.length * 2000;
  const out = encodeCue({
    id: breaks.length + 1,
    kind: breaks.length % 2 ? "splice_insert" : "time_signal",
    direction: "OUT",
    pts: 90000 + (startMs - epoch) * 90,
    duration: 540000,
  });
  const cue = decodeCue(out);
  const endMs = startMs + cue.duration / 90;
  const inside =
    id === "outage"
      ? undefined
      : encodeCue({
          ...cue,
          direction: "IN",
          duration: 0,
          pts: cue.pts + cue.duration,
        });
  const { breaks: compiled, rejected } = compileBreaks(
    { startMs: epoch, pts: 90000, segments: 100 },
    [
      { section: out, track: "A", arrivalMs: startMs },
      { section: out, track: "B", arrivalMs: startMs },
      ...(inside ? [{ section: inside, track: "B", arrivalMs: endMs }] : []),
    ],
  );
  assert.equal(compiled.length, 1);
  assert.deepEqual(rejected, { duplicate: 1 });
  const [marker] = compiled;
  assert.equal(marker.startMs, startMs);
  assert.equal(marker.endMs, endMs);
  const tag = marker.tag;
  assert.equal(tag.includes("SCTE35-IN="), Boolean(inside));
  assert.ok(tag.includes(`ID="${marker.id}"`));
  ranges.set(startMs, tag);
  const decision =
    durationMs === null ? null : { id: `decision-${id}`, durationMs };
  const segments = ledger.fillBreak(marker, decision);
  assert.equal(segments.map((s) => s.kind).join(" "), expected);
  breaks.push({ marker, decision, segments });
  for (const segment of segments) markerBySegment.set(segment, marker);
  timeline.push(...segments);
  program();
  assert.equal(timeline.at(-1).startMs, marker.endMs);
}
timeline.forEach(encode);
const playlist = "index.m3u8";
writeFileSync(
  dir + "/" + playlist,
  [
    "#EXTM3U",
    "#EXT-X-VERSION:3",
    "#EXT-X-TARGETDURATION:2",
    "#EXT-X-MEDIA-SEQUENCE:0",
    "#EXT-X-PLAYLIST-TYPE:VOD",
    `#EXT-X-PROGRAM-DATE-TIME:${new Date(epoch).toISOString()}`,
    ...timeline.flatMap(({ startMs }, i) => [
      ...(ranges.has(startMs) ? [ranges.get(startMs)] : []),
      "#EXTINF:2,",
      `${i}.ts`,
    ]),
    "#EXT-X-ENDLIST",
    "",
  ].join("\n"),
);
const packets = run("ffprobe", [
  "-v",
  "error",
  "-show_packets",
  "-show_entries",
  "packet=stream_index,pts,duration",
  "-of",
  "csv=p=0",
  playlist,
]);
const counts = [0, 0];
for (const line of packets.toString().trim().split("\n")) {
  const [track, pts, duration] = line.split(",").map(Number);
  assert.ok(track === 0 || track === 1);
  assert.equal(duration, track === 0 ? 3750 : 1920);
  assert.equal(pts, 90000 + counts[track]++ * duration);
}
assert.deepEqual(counts, [
  timeline.length * 48,
  Math.round((timeline.length * 96000) / 1024),
]);
const pixels = ffmpeg(
  "-i",
  playlist,
  "-map",
  "0:v",
  "-vf",
  "crop=2:2:0:0",
  "-fps_mode",
  "passthrough",
  "-pix_fmt",
  "rgb24",
  "-threads",
  "1",
  "-f",
  "rawvideo",
  "pipe:1",
  "-map",
  "0:a",
  "-f",
  "s16le",
  "audio.pcm",
);
assert.equal(pixels.length, counts[0] * 12);
const pcm = readFileSync(dir + "/audio.pcm");
assert.equal(pcm.length, counts[1] * 1024 * 2);
const observations = timeline.map((segment, i) => {
  const { rgb, hz } =
    sources[segment.kind === "ad" ? segment.id : segment.kind];
  for (let frame = 48 * i; frame < 48 * (i + 1); frame++)
    for (let c = 0; c < 3; c++)
      assert.ok(
        Math.abs(pixels[frame * 12 + c] - rgb[c]) <= 8,
        `video ${i}:${frame}`,
      );
  let crossings = 0,
    energy = 0;
  // Measure the middle second, excluding AAC boundary transients.
  for (let sample = i * 96000 + 24000; sample < i * 96000 + 72000; sample++) {
    const value = pcm.readInt16LE(2 * sample);
    energy += value ** 2;
    if (value > 0 && pcm.readInt16LE(2 * sample - 2) <= 0) crossings++;
  }
  assert.ok(
    energy / 48000 > 1000 ** 2 && Math.abs(crossings - hz) <= 2,
    `audio ${i}:${crossings}`,
  );
  const marker = markerBySegment.get(segment);
  const entry = ledger.frame(marker, segment);
  if (segment.kind !== "ad") assert.equal(entry, null);
  assert.equal(ledger.frame(marker, segment), null);
  return { ...segment, hz: crossings, entryId: entry?.entryId ?? null };
});
assert.deepEqual(
  ledger.entries().map((e) => e.decisionId),
  ["decision-partial", "decision-return"],
);
const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const files = [playlist, ...timeline.map((_, i) => `${i}.ts`)];
const evidence = {
  head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sourceSha256: Object.fromEntries(
    ["live-ads.mjs", "live-ads-proof.mjs", "scte.mjs", "breaks.mjs"].map(
      (file) => [file, digest(new URL(file, import.meta.url))],
    ),
  ),
  node: process.version,
  platform: process.platform,
  arch: process.arch,
  ffmpeg: run("ffmpeg", ["-version"]).toString().split("\n")[0],
  breaks,
  observations,
  entries: ledger.entries(),
  videoFrames: counts[0],
  audioPackets: counts[1],
  sha256: Object.fromEntries(
    files.map((file) => [file, digest(dir + "/" + file)]),
  ),
};
writeFileSync(dir + "/proof.json", JSON.stringify(evidence, null, 2) + "\n");
console.log({
  videoFrames: counts[0],
  audioPackets: counts[1],
  entries: ledger.entries().length,
});
