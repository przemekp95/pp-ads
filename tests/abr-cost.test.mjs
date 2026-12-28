import assert from "node:assert/strict";
import test from "node:test";
import { summarize } from "../scripts/abr-cost.mjs";
const jobs = Array.from({ length: 20 }, (_, i) => {
  const durationMs = i === 0 ? 8500 : 2500 + 500 * Math.floor(i / 4);
  const heights = [360, 540, 720, 1080].slice(0, 4 - (i % 4));
  const frames = heights.map(() => (durationMs * 24) / 1000);
  return {
    name: "sample-" + i + ".webm",
    digest: i.toString(16).padStart(64, "0"),
    jobId: "00000000-0000-4000-8000-" + String(i).padStart(12, "0"),
    version: "ffmpeg version test",
    log: ["frame=123"],
    elapsedMs: 1000,
    durationMs,
    heights,
    boundariesMs: Array.from(
      { length: Math.ceil(durationMs / 2000) },
      (_, n) => n * 2000,
    ),
    framesByFormat: { "master.m3u8": frames, "manifest.mpd": frames },
    defects: [],
  };
});
test("weight by input seconds, require explicit price, round once to micro-PLN", () => {
  const value = summarize(jobs);
  assert.equal(value.sourceMs, 76000);
  assert.equal(value.secondsPerMinute, 1200 / 76);
  assert.equal(value.microsPerMinute, null);
  assert.equal(summarize(jobs, 3600000).microsPerMinute, 15789);
  for (const price of [0, -5, NaN, 0.3, "5000"])
    assert.throws(() => summarize(jobs, price));
});
test("reject partial, repeated and defective evidence including shortened independent format", () => {
  assert.throws(() => summarize(jobs.slice(1)));
  for (const patch of [
    { jobId: jobs[1].jobId },
    { digest: jobs[1].digest },
    { defects: ["HEIGHT"] },
    { elapsedMs: 0 },
    { heights: [360] },
    {
      framesByFormat: {
        ...jobs[0].framesByFormat,
        "manifest.mpd": [204, 204, 204, 203],
      },
    },
    { boundariesMs: [0, 2000, 4000, 8001] },
    { log: [] },
  ]) {
    assert.throws(() =>
      summarize([{ ...jobs[0], ...patch }, ...jobs.slice(1)]),
    );
  }
});
import { audit } from "../scripts/abr-cost.mjs";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
test("matching metadata cannot mask empty manifests or absent CMAF", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "abr-empty-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hash = (data) => createHash("sha256").update(data).digest("hex");
  const rows = jobs.map(({ name, defects, ...j }) => {
    const digest = hash(name);
    const path = join(dir, ".local", "abr", digest);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(dir, name), name);
    const names = [
      "master.m3u8",
      "manifest.mpd",
      ...j.heights.map((_, i) => `media_${i}.m3u8`),
    ];
    const files = Object.fromEntries(names.map((k) => [k, hash("")]));
    for (const file of names) writeFileSync(join(path, file), "");
    writeFileSync(
      join(path, "report.json"),
      JSON.stringify({ ...j, digest, files }),
    );
    return {
      ...j,
      defects,
      digest,
      name,
      objectCount: names.length,
      secondsPerMinute: (60 * j.elapsedMs) / j.durationMs,
    };
  });
  writeFileSync(join(dir, "results.json"), JSON.stringify(rows));
  await assert.rejects(audit(dir), /ABR_EMPTY/);
});
