import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { verifyEvidence, verifyCycle, digest } from "./quality-audit.mjs";
import { appendFileSync } from "node:fs";
import {
  Quality,
  tracks,
  replaySignals,
  requireHealthyReplay,
} from "./quality.mjs";
import { matrix, baseline, faults } from "./quality-audit.mjs";
mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/quality-");
console.log(dir);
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
for (const fault of faults)
  await Promise.all(tracks.map((track) => generate(track, fault)));
const quality = new Quality(),
  windows = [];
async function read(inputs) {
  const readings = {},
    media = {};
  await Promise.all(
    tracks.map(async (t) => {
      const path = dir + "/" + t + "-" + inputs[t] + ".ts";
      let result;
      try {
        result = await encode(
          process.execPath,
          [import.meta.dirname + "/quality-probe.mjs", t, path],
          { timeout: 8000 },
        );
      } catch (e) {
        if (
          inputs[t] !== "missing" ||
          e.code !== 1 ||
          e.stderr !== "Probe unavailable\n" ||
          e.stdout
        )
          throw Error("Unexpected probe failure");
        readings[t] = null;
        return;
      }
      const record = JSON.parse(result.stdout);
      appendFileSync(dir + "/" + t + ".ndjson", result.stdout, { mode: 0o600 });
      readings[t] = record.id;
      media[t] = record.faults;
    }),
  );
  return { readings, media };
}
const plan = matrix();
const normal = await read(plan[0].inputs);
for (const [i, step] of plan.entries()) {
  const sample = i === 0 || step.reuse ? normal : await read(step.inputs);
  const row = quality.observe(step.metrics, sample.media);
  assert.deepEqual(row.active, step.alarms);
  for (const event of row.events)
    assert.ok(readFileSync(event.runbook, "utf8").length);
  windows.push({ ...row, inputs: step.inputs, readings: sample.readings });
  if (i > 0 && i % 2 === 0) verifyCycle(windows[i - 1], row);
}
assert.equal(windows.length, 157);
assert.equal(windows.flatMap((w) => w.events).length, 170);
let replay;
if (process.argv[2]) {
  let raw, signals;
  try {
    raw = readFileSync(process.argv[2]);
    signals = replaySignals(JSON.parse(raw.toString()));
  } catch {
    throw Error("Invalid local replay report");
  }
  const row = quality.observe({ ...baseline, ...signals }, normal.media);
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
  telemetry: Object.fromEntries(
    tracks.map((t) => [t, digest(readFileSync(dir + "/" + t + ".ndjson"))]),
  ),
  replay,
  head: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  node: process.version,
  platform: process.platform,
  decoder: execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split(
    " ",
  )[2],
  modules: Object.fromEntries(
    ["quality", "quality-probe", "quality-proof", "quality-audit"].map(
      (name) => [
        name,
        digest(readFileSync(import.meta.dirname + "/" + name + ".mjs")),
      ],
    ),
  ),
  files,
  windows,
};

const level = (w) =>
  w
    ? "<td>" +
      [
        w.decisions.p95,
        w.decisions.p99,
        w.vod.p95,
        w.live.p95,
        ((100 * w.bufferMs) / w.playMs).toFixed(2),
        w.abrHeight,
        w.utcDriftMs,
        w.epgGapMs,
        w.markerOk ? "OK" : "Błąd",
        w.markerLateMs,
        w.oldestMs,
        w.ledgerDelta,
        w.manifestAgeMs,
      ]
        .map((n) => n ?? "—")
        .join("</td><td>") +
      "</td>"
    : '<td colspan="13">Brak danych</td>';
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
  '<!doctype html><meta charset="utf-8"><title>PP TV • QoE</title><style>body{font:15px system-ui;background:#091427;color:white}td,th{padding:.5rem;text-align:left}tr:nth-child(even){background:#173049}</style><h1>PP TV • próby lokalne</h1><p>157 okien • 85 alarmów i 85 powrotów • czas UTC</p><p>Poniższe okna mają syntetyczne metryki. Dekodowanie wykonano na próbkach FFmpeg.</p>' +
    (replay
      ? "<p>Osobna próba Chromium • live p95 " +
        replay.live.p95.toFixed(1) +
        " ms • bufor " +
        replay.bufferMs +
        " ms / " +
        replay.playMs +
        " ms</p>"
      : "") +
    "<table><tr><th>UTC</th><th>Ślad</th><th>Aktywne</th><th>Decyzja p95 ms</th><th>Decyzja p99 ms</th><th>VOD p95 ms</th><th>Live p95 ms</th><th>Bufor %</th><th>ABR px</th><th>UTC ms</th><th>Luka EPG ms</th><th>SCTE-35</th><th>Spóźnienie ms</th><th>Kolejka ms</th><th>Różnica księgi</th><th>Wiek manifestu ms</th><th>Zmiana i ślad początku</th></tr>" +
    rows.join("") +
    "</table>",
);
report.dashboard = digest(readFileSync(dir + "/dashboard.html"));
verifyEvidence(dir, report);
const raw = JSON.stringify(report, null, 2);
writeFileSync(dir + "/report.json", raw);
console.log(
  "PASS",
  digest(raw),
  windows.length,
  windows.flatMap((w) => w.events).length,
);
