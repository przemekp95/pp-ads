// Audit a completed scripts/abr-batch.mjs directory. Never encode or modify it.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

function measured(jobs, hourly) {
  const sum = (key) => jobs.reduce((total, j) => total + j[key], 0);
  const sourceMs = sum("durationMs"),
    elapsedMs = sum("elapsedMs");
  assert.ok(Number.isSafeInteger(elapsedMs));
  const denominator = 60n * BigInt(sourceMs);
  const charge =
    hourly === undefined
      ? null
      : Number(
          (BigInt(hourly) * BigInt(elapsedMs) + denominator / 2n) / denominator,
        );
  assert.ok(charge === null || Number.isSafeInteger(charge));
  const times = jobs.map((j) => j.elapsedMs).sort((a, b) => a - b);
  return {
    files: jobs.length,
    sourceMs,
    elapsedMs,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1],
    secondsPerMinute: (60 * elapsedMs) / sourceMs,
    microsPerMinute: charge,
  };
}
export function summarize(jobs, hourly) {
  assert.equal(jobs.length, 20);
  if (hourly !== undefined)
    assert.ok(Number.isSafeInteger(hourly) && hourly > 0);
  const ladder = [360, 540, 720, 1080];
  for (const [i, j] of jobs.entries()) {
    assert.equal(j.name, `sample-${i}.webm`);
    assert.deepEqual(j.defects, []);
    assert.match(j.jobId, /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/);
    assert.match(j.digest, /^[0-9a-f]{64}$/);
    assert.match(j.version, /^ffmpeg version /);
    assert.equal(j.version, jobs[0].version);
    assert.ok(j.log.some((line) => line.startsWith("frame=")));
    assert.equal(j.durationMs, i === 0 ? 8500 : 2500 + 500 * Math.floor(i / 4));
    assert.ok(Number.isSafeInteger(j.elapsedMs) && j.elapsedMs > 0);
    assert.deepEqual(j.heights, ladder.slice(0, 4 - (i % 4)));
    assert.deepEqual(
      j.boundariesMs,
      Array.from(
        { length: Math.ceil(j.durationMs / 2000) },
        (_, n) => 2000 * n,
      ),
    );
    for (const format of ["master.m3u8", "manifest.mpd"])
      assert.deepEqual(
        j.framesByFormat[format],
        j.heights.map(() => (24 * j.durationMs) / 1000),
      );
  }
  for (const field of ["digest", "jobId"])
    assert.equal(new Set(jobs.map((j) => j[field])).size, jobs.length);
  return {
    ...measured(jobs, hourly),
    defects: 0,
    version: jobs[0].version,
    microsPerHour: hourly ?? null,
    byHeight: ladder.map((height) => ({
      height,
      ...measured(
        jobs.filter((j) => j.heights.at(-1) === height),
        hourly,
      ),
    })),
  };
}
const hash = (data) => createHash("sha256").update(data).digest("hex");
// This FFmpeg profile uses bounded 32-bit top-level box sizes.
function verifyBoxes(data, init) {
  const types = new Set();
  for (let offset = 0; offset < data.length;) {
    assert.ok(data.length - offset >= 8, "ABR_CMAF");
    const size = data.readUInt32BE(offset);
    assert.ok(size > 8 && offset + size <= data.length, "ABR_CMAF");
    types.add(data.toString("ascii", offset + 4, offset + 8));
    offset += size;
  }
  for (const type of init ? ["ftyp", "moov"] : ["moof", "mdat"])
    assert.ok(types.has(type), "ABR_CMAF");
}
function packageCheck(job, files, text) {
  const master = text.get("master.m3u8"),
    mpd = text.get("manifest.mpd");
  assert.ok(master.startsWith("#EXTM3U") && mpd.includes("<MPD "));
  const reps = [
    ...mpd.matchAll(
      /<Representation id="(\d+)"([^>]+)>([\s\S]*?)<\/Representation>/g,
    ),
  ];
  assert.equal(reps.length, job.heights.length + 3);
  for (const [index, [, id, attrs, body]] of reps.entries()) {
    assert.equal(id, String(index));
    const video = index < job.heights.length;
    if (video) assert.ok(attrs.includes(`height="${job.heights[index]}"`));
    else assert.ok(attrs.includes('mimeType="audio/mp4"'));
    assert.ok(
      body.includes('initialization="init-stream$RepresentationID$.m4s"') &&
        body.includes(
          'media="chunk-stream$RepresentationID$-$Number%05d$.m4s"',
        ),
    );
    const playlist = `media_${index}.m3u8`,
      init = `init-stream${index}.m4s`;
    assert.ok(
      master.includes(playlist) && Object.hasOwn(files, init),
      "ABR_INIT",
    );
    const hls = text.get(playlist);
    assert.ok(
      hls?.startsWith("#EXTM3U") &&
        hls.includes(`#EXT-X-MAP:URI="${init}"`) &&
        hls.includes("#EXT-X-ENDLIST"),
    );
    const chunks = hls
      .split("\n")
      .filter((line) => line && !line.startsWith("#"));
    const expected = job.boundariesMs.length;
    assert.ok(
      chunks.length === expected || (!video && chunks.length === expected + 1),
    );
    const seconds = [...hls.matchAll(/^#EXTINF:([\d.]+),/gm)].map((m) =>
      Number(m[1]),
    );
    assert.equal(seconds.length, chunks.length);
    const scale = Number(/timescale="(\d+)"/.exec(body)?.[1]);
    assert.ok(scale > 0);
    let segment = 0;
    for (const [, d, r] of body.matchAll(
      /<S (?:t="\d+" )?d="(\d+)"(?: r="(\d+)")? \/>/g,
    )) {
      const count = Number(r ?? 0) + 1;
      assert.ok(count <= chunks.length - segment);
      for (let i = 0; i < count; i++)
        assert.ok(
          Math.abs(seconds[segment++] - Number(d) / scale) < 0.001,
          "ABR_TIMELINE",
        );
    }
    assert.equal(segment, chunks.length);
    for (const [n, name] of chunks.entries()) {
      assert.equal(
        name,
        `chunk-stream${index}-${String(n + 1).padStart(5, "0")}.m4s`,
      );
      assert.ok(Object.hasOwn(files, name), "ABR_CHUNK");
    }
  }
}
export async function audit(dir, hourly) {
  const raw = await readFile(join(dir, "results.json"));
  const jobs = JSON.parse(raw);
  const metrics = summarize(jobs, hourly);
  let objects = 0,
    bytes = 0;
  for (const { name, objectCount, defects, secondsPerMinute, ...job } of jobs) {
    assert.equal(hash(await readFile(join(dir, name))), job.digest);
    assert.equal(secondsPerMinute, (60 * job.elapsedMs) / job.durationMs);
    const root = join(dir, ".local", "abr", job.digest);
    const { files, ...report } = JSON.parse(
      await readFile(join(root, "report.json")),
    );
    assert.deepEqual(report, job);
    assert.equal(Object.keys(files).length, objectCount);
    for (const key of [
      "manifest.mpd",
      "master.m3u8",
      ...job.heights.map((_, i) => `media_${i}.m3u8`),
    ])
      assert.ok(Object.hasOwn(files, key));
    const text = new Map();
    for (const [key, digest] of Object.entries(files)) {
      assert.match(key, /^[a-z0-9_-]+\.(m3u8|mpd|m4s)$/);
      const data = await readFile(join(root, key));
      assert.ok(data.length > 0, "ABR_EMPTY");
      if (key.endsWith(".m4s")) {
        verifyBoxes(data, key.startsWith("init-"));
      } else text.set(key, data.toString());
      assert.equal(hash(data), digest);
      bytes += data.length;
      objects++;
    }
    packageCheck(job, files, text);
  }
  return { ...metrics, objects, bytes, resultsSha256: hash(raw) };
}
if (import.meta.main) {
  const [, , dir, rate, ...extra] = process.argv;
  assert.ok(dir && !extra.length && (!rate || /^[1-9][0-9]*$/.test(rate)));
  console.log(
    JSON.stringify(
      await audit(dir, rate === undefined ? undefined : Number(rate)),
      null,
      2,
    ),
  );
}
