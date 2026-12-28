import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const cli = (...args) =>
  spawnSync(
    process.execPath,
    [join(import.meta.dirname, "quality-probe.mjs"), ...args],
    { encoding: "utf8" },
  );
const poison = "203.0.113.1?token=SECRET&signature=SECRET";
test("separate CLI emits only typed decoder telemetry, even on corrupt input", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "quality-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, poison);
  writeFileSync(file, "https://" + poison);
  for (const track of ["r1a", "r2b"]) {
    const { status, stdout, stderr } = cli(track, file);
    assert.equal(status, 0);
    assert.equal(stderr, "");
    assert.doesNotMatch(stdout, /SECRET|203\.0|token|signature|https:/);
    const record = JSON.parse(stdout);
    assert.equal(record.track, track);
    assert.deepEqual(record.faults, ["decode"]);
    assert.match(record.digest, /^[0-9a-f]{64}$/);
  }
});
test("unreadable inputs and invalid identities cannot leak via CLI diagnostics", () => {
  for (const args of [
    ["r1a", "https://" + poison],
    [poison, "/dev/null"],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr, "Probe unavailable\n");
  }
});
test("alarm trace rejects replay, forged resolution and missing events", async () => {
  const { verifyCycle } = await import("./quality-audit.mjs");
  const fired = {
    trace: "a",
    active: ["utc"],
    events: [{ state: "firing", origin: "a", alarm: "utc" }],
  };
  const clear = {
    trace: "b",
    active: [],
    events: [{ state: "resolved", origin: "a", alarm: "utc" }],
  };
  verifyCycle(fired, clear);
  for (const patch of [
    { trace: "a" },
    { events: [] },
    { events: [{ ...clear.events[0], origin: "c" }] },
    { events: [{ ...clear.events[0], alarm: "ledger" }] },
  ])
    assert.throws(() => verifyCycle(fired, { ...clear, ...patch }));
});
if (process.env.PP_QUALITY_EVIDENCE)
  test("verify sanitized artifact set and reject substituted telemetry", async (t) => {
    const { readFileSync, copyFileSync } = await import("node:fs");
    const { verifyEvidence, digest } = await import("./quality-audit.mjs");
    const dir = process.env.PP_QUALITY_EVIDENCE;
    const read = (name) => readFileSync(join(dir, name), "utf8");
    const report = JSON.parse(read("report.json"));
    verifyEvidence(dir, report);
    for (const change of [
      (w) => {
        delete w.inputs;
      },
      (w) => {
        delete w.values;
      },
      (w) => {
        w.values.utcDriftMs = 0;
      },
      (w) => {
        delete w.readings;
      },
    ]) {
      const mutated = structuredClone(report);
      const utc = mutated.windows.find((w) => w.active.includes("utc"));
      change(utc);
      assert.throws(() => verifyEvidence(dir, mutated));
    }
    const forged = structuredClone(report);
    const index = forged.windows.findIndex((w) => w.active.includes("utc"));
    forged.windows[index].active[0] = "ledger";
    for (const i of [index, index + 1])
      forged.windows[i].events[0].alarm = "ledger";
    assert.throws(() => verifyEvidence(dir, forged));
    const copy = mkdtempSync(join(tmpdir(), "proof-"));
    t.after(() => rmSync(copy, { recursive: true }));
    for (const name of [
      "report.json",
      "dashboard.html",
      "r1a.ndjson",
      "r2b.ndjson",
    ]) {
      assert.doesNotMatch(
        read(name),
        /https?:\/\/|(?:\d{1,3}\.){3}\d{1,3}|(?:[\da-f]{1,4}:){4}|::|bearer |token|signature|x-amz-|SECRET/i,
      );
      copyFileSync(join(dir, name), join(copy, name));
    }
    for (const name of Object.keys(report.files))
      copyFileSync(join(dir, name + ".ts"), join(copy, name + ".ts"));
    verifyEvidence(copy, report);
    const raw =
      read("r1a.ndjson").trimEnd().split("\n").reverse().join("\n") + "\n";
    writeFileSync(join(copy, "r1a.ndjson"), raw);
    assert.throws(() => verifyEvidence(copy, report));
    report.telemetry.r1a = digest(raw);
    assert.throws(() => verifyEvidence(copy, report));
  });
