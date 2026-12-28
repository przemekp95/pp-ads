import { verifyReplay } from "../fast/replay-report.mjs";
import { randomUUID } from "node:crypto";
import { decodeCue } from "../fast/scte.mjs";
import { isDeepStrictEqual } from "node:util";
export const tracks = ["r1a", "r2b"];
const mediaFaults = new Set([
  "black",
  "silence",
  "no-audio",
  "freeze",
  "decode",
  "short",
]);
function check(value) {
  if (!value) throw Error("Missing or invalid sample");
}
function timings(data) {
  check(Array.isArray(data) && data.length > 0 && data.length <= 100000);
  const ok = [];
  for (const value of data) {
    if (value === null) continue;
    check(Number.isFinite(value) && value >= 0);
    ok.push(value);
  }
  ok.sort((a, b) => a - b);
  const rank = (q) => ok[Math.ceil(q * ok.length) - 1] ?? null;
  return {
    total: data.length,
    success: ok.length,
    p95: rank(0.95),
    p99: rank(0.99),
  };
}
export function measure(s) {
  const vod = timings(s.vodMs),
    live = timings(s.liveMs),
    decisions = timings(s.decisionMs),
    latency = timings(s.latencyMs);
  const {
    playMs,
    bufferMs,
    minHeight,
    abrHeight,
    utcDriftMs,
    epgGapMs,
    oldestMs,
    ledgerDelta,
    dbTimeouts,
    rightsViolations,
    source,
    manifestAgeMs,
    markerLateMs,
  } = s;
  for (const n of [
    playMs,
    bufferMs,
    minHeight,
    abrHeight,
    epgGapMs,
    oldestMs,
    dbTimeouts,
    rightsViolations,
    manifestAgeMs,
    markerLateMs,
  ])
    check(Number.isSafeInteger(n) && n >= 0);
  check(
    Number.isSafeInteger(ledgerDelta) &&
      Number.isSafeInteger(utcDriftMs) &&
      playMs > 0 &&
      minHeight > 0 &&
      bufferMs <= playMs &&
      ["A", "B", "slate"].includes(source),
  );
  let markerOk = false;
  try {
    markerOk = isDeepStrictEqual(decodeCue(s.marker), s.expected);
  } catch {}
  const alarms = [];
  const test = (fault, code) => {
    if (fault) alarms.push(code);
  };
  test(vod.p95 > 3000 || vod.success / vod.total < 0.995, "vod-start");
  test(live.p95 > 6000 || live.success / live.total < 0.995, "live-start");
  test(latency.p95 > 30000 || latency.total !== latency.success, "live-delay");
  test(decisions.success / decisions.total < 0.999, "ad-server");
  test(decisions.p95 > 150, "decision-p95");
  test(decisions.p99 > 300, "decision-p99");
  test(bufferMs / playMs > 0.01, "buffer");
  test(abrHeight < minHeight, "abr");
  test(Math.abs(utcDriftMs) > 2000, "utc");
  test(epgGapMs > 0, "epg");
  test(!markerOk || markerLateMs > 0, "marker");
  test(oldestMs > 900000, "queue");
  test(ledgerDelta !== 0, "ledger");
  test(dbTimeouts > 0, "pool");
  test(rightsViolations > 0, "rights");
  test(source === "B", "source-a");
  test(source === "slate", "slate");
  test(manifestAgeMs > 6000, "manifest");
  return {
    alarms,
    values: {
      vod,
      live,
      decisions,
      latency,
      playMs,
      bufferMs,
      minHeight,
      abrHeight,
      utcDriftMs,
      epgGapMs,
      oldestMs,
      ledgerDelta,
      dbTimeouts,
      rightsViolations,
      source,
      manifestAgeMs,
      markerLateMs,
      markerOk,
    },
  };
}
const ticket = new Set([
  "source-a",
  "pool",
  "queue",
  "abr",
  "decision-p95",
  "decision-p99",
]);
export class Quality {
  #active = new Map();
  observe(sample, media) {
    const trace = randomUUID(),
      at = new Date().toISOString(),
      events = [];
    const current = new Set();
    let values;
    try {
      const result = measure(sample);
      values = result.values;
      for (const alarm of result.alarms) current.add(alarm);
    } catch {
      current.add("telemetry");
    }
    for (const track of tracks) {
      const faults = media?.[track];
      if (
        !Array.isArray(faults) ||
        faults.length > mediaFaults.size ||
        !Array.from(faults).every((f) => mediaFaults.has(f))
      )
        current.add(track + "-missing");
      else for (const fault of faults) current.add(track + "-" + fault);
    }
    function event(alarm, state, origin) {
      events.push({
        alarm,
        state,
        origin,
        severity: ticket.has(alarm) ? "ticket" : "page",
        runbook: "docs/runbooks/quality.md",
      });
    }
    for (const alarm of current) {
      if (this.#active.has(alarm)) continue;
      this.#active.set(alarm, trace);
      event(alarm, "firing", trace);
    }
    for (const [alarm, origin] of this.#active) {
      if (current.has(alarm)) continue;
      const track = tracks.find((t) => alarm.startsWith(t + "-"));
      if (track) {
        if (
          ["missing", "decode", "short"].some((f) =>
            current.has(track + "-" + f),
          )
        )
          continue;
        if (alarm === track + "-silence" && current.has(track + "-no-audio"))
          continue;
        if (alarm === track + "-freeze" && current.has(track + "-black"))
          continue;
      } else {
        if (!values) continue;
        if (alarm.startsWith("decision-") && !values.decisions.success)
          continue;
        if (alarm === "source-a" && values.source !== "A") continue;
      }
      this.#active.delete(alarm);
      event(alarm, "resolved", origin);
    }
    return { trace, at, values, events, active: [...this.#active.keys()] };
  }
}
export function replaySignals(report) {
  try {
    verifyReplay(report);
    const played = report.plays.filter((p) => !p.denied);
    check(
      played.length === 13 &&
        played.every(
          (p) =>
            Number.isFinite(p.stallMs) &&
            p.stallMs >= 0 &&
            p.frames > 50 &&
            p.lastTime > 5.8,
        ),
    );
    const liveMs = played
      .filter((p) => p.mode === "live")
      .map((p) => p.startupMs);
    check(
      liveMs.length === 5 &&
        liveMs.every((ms) => Number.isFinite(ms) && ms >= 0),
    );
    return {
      liveMs,
      playMs: 6000 * played.length,
      bufferMs: Math.ceil(played.reduce((n, p) => n + p.stallMs, 0)),
    };
  } catch {
    throw Error("Invalid local replay report");
  }
}

export function requireHealthyReplay({ active, values }) {
  if (active.length) throw Error("Replay alarms: " + active.join(", "));
  return values;
}
