import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { approve } from "./schedule.mjs";
import { runPlayout } from "./playout.mjs";
const plan = approve({
  startMs: Date.UTC(2026, 0),
  items: [
    { asset: "short", seconds: 2 },
    { asset: "studio", seconds: 2 },
    { asset: "orbita3", seconds: 30 },
  ],
});
test("reject altered schedule before encoding", async () => {
  await assert.rejects(
    runPlayout({ plan: { ...plan, slots: [] } }),
    /approval/,
  );
  await assert.rejects(runPlayout({ plan, maxSegments: 0 }), /bound/);
});
test("all outputs archived with matching programme IDs and source changes", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/playout-");
  t.after(() => rmSync(dir, { recursive: true }));
  await runPlayout({
    dir,
    plan,
    maxSegments: 3,
    realtime: false,
    select: ({ index }) => ["A", "B", "slate"][index],
  });
  for (const track of ["r1a", "r1b", "r2a", "r2b"]) {
    const read = (name) => readFileSync(dir + "/" + track + "/" + name, "utf8");
    const events = JSON.parse(read("events.json"));
    assert.deepEqual(
      events.map((e) => e.id),
      plan.slots.slice(0, 3).map((s) => s.id),
    );
    assert.deepEqual(
      events.map((e) => e.source),
      ["A", "B", "slate"],
    );
    assert.match(read("index.m3u8"), /2\.ts\n#EXT-X-ENDLIST/);
  }
});
test("failed live input uses slate without disrupting other tracks", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/playout-");
  t.after(() => rmSync(dir, { recursive: true }));
  const faults = [];
  const events = await runPlayout({
    dir,
    plan,
    fromMs: plan.startMs + 2000,
    maxSegments: 1,
    onFault: ({ track }) => faults.push(track),
    realtime: false,
    beforeSelect: () => rmSync(dir + "/inputs/A.ts"),
  });
  assert.deepEqual(faults.sort(), ["r1a", "r2a"]);
  assert.deepEqual(
    events.map((e) => e.source),
    ["slate", "B", "slate", "B"],
  );
});
test("failed selector waits for sibling encoders before releasing the run", async (t) => {
  const dir = mkdtempSync(tmpdir() + "/playout-");
  t.after(() => rmSync(dir, { recursive: true }));
  let done = false;
  await assert.rejects(
    runPlayout({
      dir,
      plan,
      maxSegments: 1,
      realtime: false,
      select: async ({ track }) => {
        if (track === "r1a") throw Error("missing source");
        await new Promise((resolve) => setTimeout(resolve, 30));
        done = true;
        return "A";
      },
    }),
    /missing source/,
  );
  assert.ok(done);
});
