import { test } from "node:test";
import assert from "node:assert/strict";
import { Quality, measure } from "./quality.mjs";
import { encodeCue } from "../fast/scte.mjs";
const cue = {
  id: 1,
  kind: "splice_insert",
  direction: "OUT",
  pts: 90000,
  duration: 900000,
};
const healthy = {
  vodMs: [3000],
  liveMs: [6000],
  decisionMs: [150],
  latencyMs: [30000],
  playMs: 10000,
  bufferMs: 100,
  abrHeight: 360,
  minHeight: 360,
  utcDriftMs: -2000,
  epgGapMs: 0,
  marker: encodeCue(cue),
  expected: cue,
  markerLateMs: 0,
  oldestMs: 900000,
  ledgerDelta: 0,
  dbTimeouts: 0,
  rightsViolations: 0,
  source: "A",
  manifestAgeMs: 6000,
};
const media = { r1a: [], r2b: [] };
test("thresholds, missing samples, percentile rank and bad markers", () => {
  assert.deepEqual(measure(healthy).alarms, []);
  assert.deepEqual(
    measure({ ...healthy, decisionMs: [...Array(99).fill(100), 301] }).alarms,
    [],
  );
  assert.deepEqual(
    measure({ ...healthy, decisionMs: [...Array(98).fill(100), 301, 301] })
      .alarms,
    ["decision-p99"],
  );
  for (const bad of [null, NaN, -1, "bad", Infinity])
    assert.throws(() => measure({ ...healthy, playMs: bad }));
  assert.throws(() => measure({ ...healthy, liveMs: [] }));
  for (const marker of [null, Buffer.alloc(1), encodeCue({ ...cue, id: 2 })])
    assert.deepEqual(measure({ ...healthy, marker }).alarms, ["marker"]);
});
test("alarm lifecycle and allowlisted telemetry", () => {
  const q = new Quality();
  const privateData = "http://203.0.113.8/?token=secret";
  const sample = { ...healthy, ledgerDelta: -1, token: privateData };
  const first = q.observe(sample, { ...media, r1a: ["silence"] });
  assert.deepEqual(first.events.map((e) => e.alarm).sort(), [
    "ledger",
    "r1a-silence",
  ]);
  assert.equal(
    q.observe(sample, { ...media, r1a: ["silence"] }).events.length,
    0,
  );
  const missing = q.observe({}, null);
  assert.ok(missing.events.every((e) => e.state === "firing"));
  assert.equal(JSON.stringify(missing).includes("secret"), false);
  const clear = q.observe(healthy, media);
  assert.ok(clear.events.every((e) => e.state === "resolved"));
  assert.equal(
    clear.events.find((e) => e.alarm === "ledger").origin,
    first.trace,
  );
  assert.ok(!JSON.stringify(first).includes(privateData));
  assert.ok(
    !JSON.stringify(
      q.observe(healthy, { ...media, r2b: [privateData] }),
    ).includes(privateData),
  );
});
test("decoder errors expose only a bounded code", async () => {
  const { probe } = await import("./quality-probe.mjs");
  assert.deepEqual(await probe("/nonexistent/secret"), ["decode"]);
});
test("archive adapter rejects partial evidence and invalid timing, emits no paths", async () => {
  const { replaySignals } = await import("./quality.mjs");
  const path = "https://invalid.example/?token=secret";
  const live = {
    mode: "live",
    done: true,
    frames: 144,
    lastTime: 5.95,
    stallMs: 10.1,
    startupMs: 200,
    path,
  };
  const denied = {
    done: true,
    denied: true,
    requests: [{ status: 403 }],
    path,
  };
  const plays = [
    ...Array(5).fill(live),
    ...Array(8).fill({ ...live, mode: "catchup" }),
    ...Array(6).fill(denied),
  ];
  const trace = [
    ...Array(6).fill({ stopped: 1, restartedPeer: 1 }),
    { status: 403 },
    { status: 200 },
    { status: 200 },
  ];
  assert.throws(() => replaySignals({ plays: [], trace }));
  assert.deepEqual(replaySignals({ plays, trace }), {
    liveMs: [200, 200, 200, 200, 200],
    playMs: 78000,
    bufferMs: 132,
  });
  live.startupMs = Infinity;
  assert.throws(() => replaySignals({ plays, trace }));
});
test("outage is not proof of recovery for latency or unavailable media", () => {
  const q = new Quality();
  const first = q.observe(
    { ...healthy, decisionMs: [301], source: "B" },
    { ...media, r1a: ["black", "silence"] },
  );
  for (const fault of ["decode", "short"]) {
    const next = q.observe(
      { ...healthy, decisionMs: [null], source: "slate" },
      { ...media, r1a: [fault] },
    );
    for (const code of first.active)
      assert.ok(next.active.includes(code), code);
    assert.ok(!next.events.some((e) => e.state === "resolved"));
  }
  const noAudio = q.observe(healthy, { ...media, r1a: ["no-audio"] });
  assert.ok(noAudio.active.includes("r1a-silence"));
  assert.ok(!noAudio.active.includes("r1a-black"));
  const restored = q.observe(healthy, media);
  assert.deepEqual(restored.active, []);
  assert.equal(
    restored.events.find((e) => e.alarm === "r1a-silence").origin,
    first.trace,
  );
});
test("proof rejects active alarms from imported replay metrics", async () => {
  const { requireHealthyReplay } = await import("./quality.mjs");
  for (const patch of [{ liveMs: [6001] }, { bufferMs: 101 }]) {
    const row = new Quality().observe({ ...healthy, ...patch }, media);
    assert.throws(() => requireHealthyReplay(row), /live-start|buffer/);
  }
});
