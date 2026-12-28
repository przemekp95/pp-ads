import { mkdtempSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { createControl } from "../infra/fast/control.mjs";
import { approve } from "../infra/fast/schedule.mjs";
import { runPlayout } from "../infra/fast/playout.mjs";
import { decode } from "../infra/fast/probe.mjs";
import { compileBreaks } from "../infra/fast/breaks.mjs";
import { encodeCue } from "../infra/fast/scte.mjs";
export function windowFor(id, startMs, arrivalMs) {
  const section = encodeCue({
    id,
    kind: "splice_insert",
    direction: "OUT",
    pts: 90000,
    duration: 900000,
  });
  const result = compileBreaks({ startMs, pts: 90000, segments: 5 }, [
    { section, track: "A", arrivalMs },
  ]);
  if (arrivalMs > startMs) assert.deepEqual(result.rejected, { late: 1 });
  else assert.equal(result.breaks.length, 1);
  return result.breaks[0];
}
export function verifySwitch(rows, source, injected) {
  assert.deepEqual(rows.map((r) => r.track).sort(), [
    "r1a",
    "r1b",
    "r2a",
    "r2b",
  ]);
  for (const r of rows)
    assert.ok(r.source === source && r.issuedMs >= injected);
  const ms = Math.max(...rows.map((r) => r.issuedMs)) - injected;
  assert.ok(ms <= (source === "slate" ? 15000 : 10000));
  return ms;
}
const phases = [
  ["start", "A"],
  ["lossA", "B"],
  ["both", "slate"],
  ["recover", "A"],
  ["corrupt", "B"],
  ["restore", "A"],
  ["silent", "B"],
  ["restore", "A"],
  ["freeze", "B"],
  ["restore", "A"],
  ["encoder", "slate"],
  ["recover", "A"],
];
function distort(path, fault) {
  const args =
    fault === "silent"
      ? ["-af", "volume=0"]
      : ["-vf", "drawbox=color=red:t=fill"];
  return execFileSync(
    "ffmpeg",
    [
      "-nostdin",
      "-loglevel",
      "error",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-i",
      path,
      ...args,
      "-threads",
      "1",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-c:a",
      "aac",
      "-f",
      "mpegts",
      "pipe:1",
    ],
    { timeout: 4000 },
  );
}
if (import.meta.main) {
  const dir = mkdtempSync(".local/r65-");
  console.log(dir);
  const plan = approve({
    startMs: Math.ceil(Date.now() / 2000) * 2000 + 2000,
    items: [{ asset: "studio", seconds: 120 }],
  });
  const c = createControl({ log: dir + "/operator.jsonl" });
  const evidence = [];
  let injected;
  const faultAt = (index) => phases[index % phases.length][0];
  const events = await runPlayout({
    dir,
    plan,
    maxSegments: phases.length * 3,
    beforeSelect: async (sample) => {
      const fault = faultAt(sample.index);
      const path = dir + "/inputs/A.ts";
      injected = Date.now();
      if (fault === "lossA" || fault === "both") unlinkSync(path);
      if (fault === "both") unlinkSync(dir + "/inputs/B.ts");
      if (fault === "corrupt") writeFileSync(path, Buffer.alloc(188));
      if (["silent", "freeze"].includes(fault))
        writeFileSync(path, distort(path, fault));
      await c.sample(sample);
      if (fault === "encoder") unlinkSync(dir + "/inputs/B.ts");
      if (["restore", "recover"].includes(fault)) c.switchTo("A");
    },
    select: ({ track, index }) =>
      track === "r1a" && faultAt(index) === "encoder" ? "B" : c.select(),
    onFault: c.fault,
    onEvents: (rows) => {
      const { index, id, startMs } = rows.find((r) => r.track === "r1a");
      const [fault, source] = phases[index % phases.length];
      const tracks =
        fault === "encoder" ? rows.filter((r) => r.track === "r1a") : rows;
      const elapsedMs =
        fault === "encoder"
          ? tracks[0].issuedMs - injected
          : verifySwitch(rows, source, injected);
      assert.ok(elapsedMs >= 0 && elapsedMs <= 15000 && c.select() === source);
      const alarms = c.snapshot().alarms;
      if (fault === "silent") assert.ok(alarms.includes("A:silence"));
      if (fault === "freeze") assert.ok(alarms.includes("A:freeze"));
      evidence.push({
        index,
        id,
        startMs,
        fault,
        source,
        at: new Date(injected).toISOString(),
        elapsedMs,
        alarms,
      });
    },
  });
  c.end();
  for (const { track, index, source } of events) {
    const expected = evidence[index];
    assert.equal(
      source,
      expected.fault === "encoder" && track !== "r1a" ? "A" : expected.source,
    );
    assert.deepEqual(
      decode(readFileSync(dir + "/" + track + "/" + index + ".ts"), index),
      Array(2).fill({ picture: source, sound: true }),
    );
  }
  writeFileSync(dir + "/proof.json", JSON.stringify(evidence));
  console.log({
    decoded: events.length,
    maxMs: Math.max(...evidence.map((r) => r.elapsedMs)),
  });
}
