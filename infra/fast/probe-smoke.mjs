import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { approve, epg } from "./schedule.mjs";
import { runPlayout } from "./playout.mjs";
import { probe } from "./probe.mjs";

mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/probe-");
const sources = ["A", "A", "A", "B", "slate", "A"];
const fromMs = Math.ceil(Date.now() / 1000) * 1000 + 4000;
const draft = {
  startMs: fromMs - 28000,
  items: ["orbita1", "studio", "short", "studio", "studio", "studio"]
    .map((asset, index) => ({
      asset,
      seconds: index === 0 ? 30 : index === 5 ? 4 : 2,
    }))
    .concat({ asset: "studio", seconds: 3558 }),
};
const plan = approve(draft);
const slots = epg(draft).slots.slice(0, sources.length);
assert.deepEqual(slots, plan.slots.slice(0, sources.length));
console.log(dir);
await runPlayout({
  dir,
  plan,
  fromMs,
  maxSegments: sources.length,
  realtime: true,
  select: ({ index }) => sources[index],
});
const archive = JSON.parse(readFileSync(dir + "/plan.json"));
assert.equal(archive.revision, plan.revision);
assert.equal(archive.realtime, true);
assert.equal(archive.fromMs, fromMs);
assert.equal(archive.maxSegments, sources.length);
function analyze(track) {
  const read = (name) => {
    try {
      return readFileSync(dir + "/" + track + "/" + name);
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
  };
  return probe(
    slots,
    track,
    JSON.parse(read("events.json") ?? "[]"),
    String(read("index.m3u8") ?? ""),
    read,
    archive,
  );
}
const reports = ["r1a", "r2b"].map(analyze);
const hash = (name) =>
  createHash("sha256")
    .update(readFileSync(new URL(name, import.meta.url)))
    .digest("hex");
const proof = {
  scope: "local-offline-smoke",
  acceptedB1: false,
  acceptedU2: false,
  base: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version,
  platform: process.platform,
  ffmpeg: execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split(
    "\n",
  )[0],
  sha256: Object.fromEntries(
    ["probe-smoke", "probe", "playout", "schedule"].map((n) => [
      n,
      hash(n + ".mjs"),
    ]),
  ),
  revision: plan.revision,
  slots,
  fromMs: archive.fromMs,
  maxSegments: archive.maxSegments,
  sources,
  reports,
};
writeFileSync(dir + "/proof.json", JSON.stringify(proof, null, 2));
for (const { track, chart, rows, aligned, good, total } of reports) {
  console.log({
    track,
    chart,
    good,
    total,
    maxDriftMs: Math.max(...rows.map((r) => Math.abs(r.driftMs))),
  });
  assert.ok(aligned);
  assert.deepEqual(
    rows.map((r) => r.source),
    sources,
  );
  assert.ok(rows.every((r) => Math.abs(r.driftMs) <= 2000));
  assert.ok(
    rows[4].samples.length === 2 &&
      rows[4].samples.every((s) => s.picture === "slate" && s.sound),
  );
  assert.deepEqual(rows[4].verdict, ["slate", "slate"]);
  assert.equal(chart, "++++++++xx++");
}
