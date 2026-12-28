import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Quality, tracks } from "./quality.mjs";
import { encodeCue } from "../fast/scte.mjs";
const expected = {
  kind: "splice_insert",
  direction: "OUT",
  pts: 90000,
  id: 7,
  duration: 900000,
};
export const baseline = {
  vodMs: [800],
  liveMs: [1100],
  decisionMs: [100],
  latencyMs: [7000],
  playMs: 60000,
  bufferMs: 120,
  abrHeight: 720,
  minHeight: 360,
  utcDriftMs: 12,
  epgGapMs: 0,
  expected,
  marker: encodeCue(expected),
  markerLateMs: 0,
  oldestMs: 1000,
  ledgerDelta: 0,
  dbTimeouts: 0,
  rightsViolations: 0,
  source: "A",
  manifestAgeMs: 1000,
};
const scenarios = {
  "vod-start": { vodMs: [3001] },
  "live-start": { liveMs: [6001] },
  "live-delay": { latencyMs: [30001] },
  "ad-server": { decisionMs: [null] },
  "decision-p95": { decisionMs: [151] },
  "decision-p99": { decisionMs: [...Array(98).fill(100), 301, 301] },
  buffer: { bufferMs: 601 },
  abr: { abrHeight: 240 },
  utc: { utcDriftMs: -2001 },
  epg: { epgGapMs: 2000 },
  marker: { markerLateMs: 2001 },
  queue: { oldestMs: 900001 },
  ledger: { ledgerDelta: 1 },
  pool: { dbTimeouts: 1 },
  rights: { rightsViolations: 1 },
  "source-a": { source: "B" },
  slate: { source: "slate" },
  manifest: { manifestAgeMs: 6001 },
  telemetry: { liveMs: [] },
};
export const faults = [
  "ok",
  "black",
  "silence",
  "no-audio",
  "freeze",
  "decode",
  "short",
];

export function matrix() {
  const ok = { r1a: "ok", r2b: "ok" };
  const healthy = { inputs: ok, metrics: baseline, alarms: [] };
  const steps = [healthy];
  for (const target of [...tracks, "both"]) {
    for (const fault of [...faults.slice(1), "missing"]) {
      const inputs =
        target === "both"
          ? { r1a: fault, r2b: fault }
          : { ...ok, [target]: fault };
      const alarms = tracks
        .filter((t) => inputs[t] === fault)
        .map((t) => t + "-" + fault);
      steps.push({ inputs, metrics: baseline, alarms }, healthy);
    }
    for (const [scenario, patch] of Object.entries(scenarios)) {
      steps.push(
        {
          inputs: { ...ok, scenario },
          metrics: { ...baseline, ...patch },
          alarms: [scenario],
          reuse: true,
        },
        { ...healthy, reuse: true },
      );
    }
  }
  return steps;
}

const check = (condition) => {
  if (!condition) throw Error("Invalid quality evidence");
};
export const digest = (bytes) =>
  createHash("sha256").update(bytes).digest("hex");
export function verifyCycle(row, clear) {
  check(
    row.trace !== clear.trace &&
      row.active.length > 0 &&
      clear.active.length === 0,
  );
  for (const [window, state] of [
    [row, "firing"],
    [clear, "resolved"],
  ]) {
    check(window.events.length === row.active.length);
    check(
      window.events.every(
        (e, i) =>
          e.origin === row.trace &&
          e.state === state &&
          e.alarm === row.active[i],
      ),
    );
  }
}
export function verifyEvidence(dir, report) {
  const { windows, files, telemetry } = report;
  check(digest(readFileSync(dir + "/dashboard.html")) === report.dashboard);
  const traces = new Set();
  check(
    report.complete === true &&
      windows.length === 157 &&
      windows[0].events.length === 0 &&
      windows[0].active.length === 0,
  );
  const samples = {};
  for (const t of tracks) {
    const raw = readFileSync(dir + "/" + t + ".ndjson", "utf8");
    check(digest(raw) === telemetry[t]);
    samples[t] = raw
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line));
  }
  const plan = matrix();
  const quality = new Quality();
  const next = { r1a: 0, r2b: 0 };
  for (const [i, w] of windows.entries()) {
    check(!traces.has(w.trace) && /^[a-f0-9-]{36}$/.test(w.trace));
    traces.add(w.trace);
    if (i % 2 === 1) verifyCycle(w, windows[i + 1]);
    const step = plan[i];
    check(
      isDeepStrictEqual(w.inputs, step.inputs) &&
        isDeepStrictEqual(w.active, step.alarms),
    );
    const media = {};

    for (const t of tracks) {
      const fault = w.inputs[t];

      if (fault === "missing") {
        check(w.readings[t] === null);
        continue;
      }
      const sample = samples[t][step.reuse ? 0 : next[t]++];
      media[t] = sample.faults;
      check(
        sample.track === t &&
          sample.id === w.readings[t] &&
          (step.reuse || !traces.has(sample.id)),
      );
      traces.add(sample.id);
      check(
        sample.at <= w.at &&
          sample.digest === files[t + "-" + fault] &&
          isDeepStrictEqual(sample.faults, fault === "ok" ? [] : [fault]),
      );
    }
    const replay = quality.observe(step.metrics, media);
    check(
      isDeepStrictEqual(replay.values, w.values) &&
        isDeepStrictEqual(replay.active, w.active),
    );
    const detail = ({ alarm, state, severity, runbook }) => ({
      alarm,
      state,
      severity,
      runbook,
    });
    check(isDeepStrictEqual(replay.events.map(detail), w.events.map(detail)));
  }
  for (const t of tracks)
    check(samples[t].length === next[t] && next[t] === 41);
  for (const [name, sha] of Object.entries(files)) {
    check(/^(r1a|r2b)-[a-z-]+$/.test(name));
    check(digest(readFileSync(dir + "/" + name + ".ts")) === sha);
  }
  check(windows.flatMap((w) => w.events).length === 170);
}
if (import.meta.main) {
  try {
    const dir = process.argv[2];
    const raw = readFileSync(dir + "/report.json");
    check(digest(raw) === process.argv[3]);
    verifyEvidence(dir, JSON.parse(raw));
    console.log("PASS");
  } catch {
    console.error("Invalid quality evidence");
    process.exitCode = 1;
  }
}
