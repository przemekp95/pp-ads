import { utimesSync as setTime } from "node:fs";
function touch(dir, now) {
  for (const id of ["A", "B"])
    setTime(dir + "/inputs/" + id + ".ts", now / 1000, now / 1000);
}
import test from "node:test";
import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { createControl } from "./control.mjs";
import { prepareSources } from "./playout.mjs";

function setup(t) {
  const dir = mkdtempSync(tmpdir() + "/pp-switch-");
  t.after(() => rmSync(dir, { recursive: true }));
  return dir;
}
test("loss of A, then both, then recovery needs an operator to rejoin", async (t) => {
  const dir = setup(t);
  const log = dir + "/audit.jsonl";
  const c = createControl({ log });
  assert.equal(c.select(), "slate");
  assert.throws(() => c.switchTo("A"));
  await fixture(dir);
  const sample = () => c.sample({ dir, index: 0 });
  await sample();
  assert.equal(c.select(), "A");
  unlinkSync(dir + "/inputs/A.ts");
  await sample();
  assert.equal(c.select(), "B");
  assert.throws(() => c.switchTo("A"));
  unlinkSync(dir + "/inputs/B.ts");
  await sample();
  assert.equal(c.select(), "slate");
  await fixture(dir);
  await sample();
  assert.equal(c.select(), "slate");
  c.switchTo("B");
  assert.equal(c.select(), "B");
  c.switchTo("A");
  assert.equal(c.select(), "A");
  assert.throws(() => c.switchTo("constructor"));
  assert.ok(
    readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map(JSON.parse)
      .some((x) => x.event === "operator" && x.source === "A"),
  );
});
test("actual decoded silence, frozen picture, clock drift and stalled manifests trip alarms", async (t) => {
  const dir = setup(t);
  const c = createControl({});
  await fixture(dir);
  const sample = () => c.sample({ dir, index: 0 });
  await sample();
  for (const [fault, video, audio] of [
    ["silence", "testsrc2", "anullsrc=r=48000"],
    ["freeze", "color=blue", "sine=r=48000"],
    ["drift", "testsrc2", "sine=r=48000"],
  ]) {
    execFileSync("ffmpeg", [
      "-y",
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      video,
      "-itsoffset",
      fault === "drift" ? "0.4" : "0",
      "-f",
      "lavfi",
      "-i",
      audio,
      "-t",
      "2",
      "-threads",
      "1",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      dir + "/inputs/A.ts",
    ]);
    await sample();
    assert.ok(c.snapshot().inputs.A.alarms.includes(fault), fault);
  }
  writeFileSync(dir + "/inputs/A.ts", "broken");
  await sample();
  assert.equal(c.select(), "B");
  await c.sample({ dir, index: 2 });
  assert.equal(c.select(), "slate");
  assert.throws(() => c.switchTo("B"));
});
async function fixture(dir) {
  await prepareSources(dir);
  for (const name of ["A", "B"])
    copyFileSync(dir + "/inputs/vod.ts", dir + "/inputs/" + name + ".ts");
}
test("operator route requires loopback origin and current state, no switching blind", async (t) => {
  const { controlRoute } = await import("./control.mjs");
  const { createServer } = await import("node:http");
  const c = createControl();
  const dir = setup(t);
  const server = createServer(async (req, res) => {
    if (!(await controlRoute(req, res, c))) res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const origin = "http://127.0.0.1:" + server.address().port;
  const post = (path, headers) =>
    fetch(origin + "/control/" + path, { method: "POST", headers });
  assert.equal((await post("A", {})).status, 403);
  assert.equal((await post("A", { origin })).status, 409);
  await fixture(dir);
  await c.sample({ dir, index: 0 });
  const state = await (await fetch(origin + "/control.json")).json();
  const headers = { origin, "if-match": state.version };
  assert.equal((await post("B", headers)).status, 200);
  assert.equal((await post("A", headers)).status, 409);
  assert.equal(c.select(), "B");
  assert.equal(
    (await fetch(origin + "/control/A.webm")).headers.get("content-type"),
    "video/webm",
  );
  assert.equal((await fetch(origin + "/control/missing")).status, 404);
});
test("stopped encoder ages into slate and cannot recover without explicit return", async (t) => {
  let now = 1800000000000;
  const dir = setup(t);
  const c = createControl({ clock: () => now });
  await fixture(dir);
  touch(dir, now);
  await c.sample({ dir, index: 0 });
  now += 6001;
  assert.equal(c.select(), "slate");
  assert.ok(c.snapshot().alarms.includes("encoder:stale"));
  touch(dir, now);
  await c.sample({ dir, index: 0 });
  assert.equal(c.select(), "slate");
  c.switchTo("A");
  assert.equal(c.select(), "A");
});
test("normal end freezes alarms and a new trial cannot inherit the previous switch", async (t) => {
  let now = 1800000000000;
  const c = createControl({ clock: () => now });
  const dir = setup(t);
  await fixture(dir);
  touch(dir, now);
  c.begin();
  await c.sample({ dir, index: 0 });
  c.switchTo("slate");
  const version = c.snapshot().version;
  c.end();
  now += 9000;
  assert.deepEqual(c.snapshot().alarms, []);
  assert.throws(() => c.switchTo("B"));
  c.begin();
  assert.notEqual(c.snapshot().version, version);
  assert.equal(c.preview("A"), undefined);
  touch(dir, now);
  await c.sample({ dir, index: 0 });
  assert.equal(c.select(), "A");
  c.end(true);
  assert.equal(c.snapshot().status, "failed");
  assert.equal(c.select(), "slate");
});
test("operator sees the just-published manifest and will not select stale previews", async (t) => {
  const dir = setup(t);
  const c = createControl();
  await fixture(dir);
  await c.sample({ dir, index: 0 });
  const { mkdirSync, utimesSync } = await import("node:fs");
  for (const track of ["r1a", "r1b", "r2a", "r2b"]) {
    mkdirSync(dir + "/" + track);
    writeFileSync(dir + "/" + track + "/index.m3u8", "#EXTM3U\n");
  }
  assert.ok(c.snapshot().manifests.r1a < 1000);
  utimesSync(dir + "/r1a/index.m3u8", 1, 1);
  assert.equal(c.snapshot().source, "slate");
  assert.throws(() => c.switchTo("A"));
});
