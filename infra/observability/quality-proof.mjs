import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { probe } from "./quality-probe.mjs";
import {
  Quality,
  tracks,
  replaySignals,
  requireHealthyReplay,
} from "./quality.mjs";
import { encodeCue } from "../fast/scte.mjs";
mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/quality-");
console.log(dir);
const expected = {
  kind: "splice_insert",
  direction: "OUT",
  pts: 90000,
  id: 7,
  duration: 900000,
};
const baseline = {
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
const encode = promisify(execFile);
const files = {};
async function generate(track, fault) {
  const path = dir + "/" + track + "-" + fault + ".ts";
  const video =
    { black: "color=black", freeze: "color=blue" }[fault] ?? "testsrc2";
  const duration = fault === "short" ? 1 : 2;
  const tone = track === "r1a" ? 440 : 660;
  const audio =
    fault === "silence"
      ? "anullsrc=r=48000:cl=mono"
      : "sine=f=" + tone + ":r=48000";
  if (fault === "decode") writeFileSync(path, Buffer.alloc(500));
  else
    await encode(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        "-f",
        "lavfi",
        "-i",
        video +
          (video === "testsrc2" ? "=" : ":") +
          "s=320x180:r=24:d=" +
          duration,
        ...(fault === "no-audio"
          ? []
          : ["-f", "lavfi", "-i", audio + ":d=" + duration]),
        "-t",
        String(duration),
        "-threads",
        "1",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-g",
        "48",
        "-c:a",
        "aac",
        "-f",
        "mpegts",
        path,
      ],
      { timeout: 5000 },
    );
  files[track + "-" + fault] = createHash("sha256")
    .update(readFileSync(path))
    .digest("hex");
}
const faults = [
  "ok",
  "black",
  "silence",
  "no-audio",
  "freeze",
  "decode",
  "short",
];
for (const fault of faults)
  await Promise.all(tracks.map((track) => generate(track, fault)));
const quality = new Quality(),
  windows = [];
async function read(inputs) {
  const rows = await Promise.all(
    tracks.map(async (t) => [
      t,
      await probe(dir + "/" + t + "-" + inputs[t] + ".ts"),
    ]),
  );
  return Object.fromEntries(rows);
}
const ok = { r1a: "ok", r2b: "ok" };
function observe(input, media, codes, inputs) {
  const row = quality.observe(input, media);
  assert.deepEqual(row.active.slice().sort(), codes.slice().sort());
  for (const event of row.events)
    assert.ok(readFileSync(event.runbook, "utf8").length);
  windows.push({ ...row, inputs });
  return row;
}
const normal = await read(ok);
observe(baseline, normal, [], ok);
function verifyCycle(row, clear) {
  assert.equal(row.events.length, row.active.length);
  assert.equal(clear.events.length, row.events.length);
  assert.ok(
    clear.events.every((e) => e.origin === row.trace && e.state === "resolved"),
  );
}
for (let trial = 0; trial < 3; trial++) {
  for (const fault of faults.slice(1)) {
    const inputs =
      trial === 2
        ? { r1a: fault, r2b: fault }
        : { ...ok, [tracks[trial]]: fault };
    const alarms = tracks
      .filter((t) => inputs[t] === fault)
      .map((t) => t + "-" + fault);
    const row = observe(baseline, await read(inputs), alarms, inputs);
    verifyCycle(row, observe(baseline, await read(ok), [], ok));
  }
  for (const [code, patch] of Object.entries(scenarios)) {
    const row = observe({ ...baseline, ...patch }, normal, [code]);
    verifyCycle(row, observe(baseline, normal, []));
  }
}
assert.equal(windows.length, 151);
assert.equal(windows.flatMap((w) => w.events).length, 162);
let replay;
if (process.argv[2]) {
  let raw, signals;
  try {
    raw = readFileSync(process.argv[2]);
    signals = replaySignals(JSON.parse(raw.toString()));
  } catch {
    throw Error("Invalid local replay report");
  }
  const row = quality.observe({ ...baseline, ...signals }, normal);
  const values = requireHealthyReplay(row);
  replay = {
    digest: createHash("sha256").update(raw).digest("hex"),
    trace: row.trace,
    active: row.active,
    live: values.live,
    playMs: values.playMs,
    bufferMs: values.bufferMs,
  };
}
const report = {
  complete: true,
  replay,
  head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version,
  files,
  windows,
};
writeFileSync(dir + "/report.json", JSON.stringify(report, null, 2));
const level = (w) =>
  w
    ? "<td>" +
      [
        w.decisions.p95,
        w.vod.p95,
        w.live.p95,
        ((100 * w.bufferMs) / w.playMs).toFixed(2),
        w.abrHeight,
      ]
        .map((n) => n ?? "—")
        .join("</td><td>") +
      "</td>"
    : '<td colspan="5">Brak danych</td>';
const rows = windows.map(
  ({ at, trace, active, events, values }) =>
    "<tr><td>" +
    at +
    "</td><td>" +
    trace +
    "</td><td>" +
    (active.join(", ") || "OK") +
    "</td>" +
    level(values) +
    "<td>" +
    events.map((e) => e.state + " " + e.alarm + " " + e.origin).join("<br>") +
    "</td></tr>",
);
writeFileSync(
  dir + "/dashboard.html",
  '<!doctype html><meta charset="utf-8"><title>PP TV • QoE</title><style>body{font:15px system-ui;background:#091427;color:white}td,th{padding:.5rem;text-align:left}tr:nth-child(even){background:#173049}</style><h1>PP TV • próby lokalne</h1><p>151 okien • 81 alarmów i 81 powrotów • czas UTC</p><p>Poniższe okna mają syntetyczne metryki. Dekodowanie wykonano na próbkach FFmpeg.</p>' +
    (replay
      ? "<p>Osobna próba Chromium • live p95 " +
        replay.live.p95.toFixed(1) +
        " ms • bufor " +
        replay.bufferMs +
        " ms / " +
        replay.playMs +
        " ms</p>"
      : "") +
    "<table><tr><th>UTC</th><th>Ślad</th><th>Aktywne</th><th>Decyzja p95 ms</th><th>VOD p95 ms</th><th>Live p95 ms</th><th>Bufor %</th><th>ABR px</th><th>Zmiana i ślad początku</th></tr>" +
    rows.join("") +
    "</table>",
);
console.log("PASS", windows.length, windows.flatMap((w) => w.events).length);
