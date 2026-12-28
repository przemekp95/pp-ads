import { pagePath } from "./page-path.mjs";
import { appendFileSync, mkdirSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execute = promisify(execFile);
const tracks = ["r1a", "r1b", "r2a", "r2b"];
const inputs = ["A", "B"];
const stale = 6000;

async function inspect(file, clock) {
  try {
    const timestamp = statSync(file).mtimeMs;
    // Read timestamps as structured stream data. Decoder diagnostics from
    // concurrent audio and video filters can interleave on stderr.
    const { stdout: metadata } = await execute(
      "ffprobe",
      [
        "-v",
        "error",
        "-f",
        "mpegts",
        "-show_entries",
        "stream=codec_type,start_time",
        "-of",
        "json",
        file,
      ],
      { timeout: 1000, maxBuffer: 16384 },
    );
    const { streams } = JSON.parse(metadata);
    const start = (type) =>
      Number(streams.find((row) => row.codec_type === type)?.start_time);
    const { stdout, stderr } = await execute(
      "ffmpeg",
      [
        "-nostdin",
        "-hide_banner",
        "-xerror",
        "-filter_threads",
        "1",
        "-threads",
        "1",
        "-f",
        "mpegts",
        "-i",
        file,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-vf",
        "freezedetect=n=-55dB:d=1.2",
        "-af",
        "silencedetect=n=-45dB:d=1.2",
        "-t",
        "2",
        "-c:v",
        "libvpx-vp9",
        "-deadline",
        "realtime",
        "-cpu-used",
        "8",
        "-threads",
        "1",
        "-c:a",
        "libopus",
        "-f",
        "webm",
        "pipe:1",
      ],
      { timeout: 3000, maxBuffer: 1024 * 1024, encoding: "buffer" },
    );
    const trace = stderr.toString();
    const driftMs = Math.round((start("video") - start("audio")) * 1000);
    if (!Number.isFinite(driftMs) || !stdout.length)
      throw Error("missing stream");
    const alarms = [];
    if (trace.includes("silence_start:")) alarms.push("silence");
    if (trace.includes("freeze_start:")) alarms.push("freeze");
    if (Math.abs(driftMs) > 100) alarms.push("drift");
    if (clock() - timestamp > stale) alarms.push("stale");
    return { metrics: { alarms, driftMs }, preview: stdout };
  } catch {
    return { metrics: { alarms: ["missing"], driftMs: null } };
  }
}

export function createControl({ log, clock = Date.now } = {}) {
  let source = "slate",
    initialized = false,
    updated = null,
    revision = 0;
  let faultTrack = null,
    version = randomUUID(),
    outputDir,
    expectManifest = false;
  let readings = {},
    manifests = {},
    previews = {},
    alarms = [];
  const history = [];
  let session = randomUUID(),
    status = "idle";
  function record(event, detail) {
    const entry = {
      session,
      event,
      at: new Date(clock()).toISOString(),
      ...detail,
    };
    if (log) {
      mkdirSync(dirname(log), { recursive: true });
      appendFileSync(log, JSON.stringify(entry) + "\n", {
        mode: 0o600,
        flush: true,
      });
    }
    version = randomUUID();
    history.unshift(entry);
    history.length = Math.min(24, history.length);
  }
  function evaluate() {
    if (status !== "running" || updated === null) return;
    const now = clock();
    const next = inputs.flatMap((id) =>
      readings[id].alarms.map((code) => id + ":" + code),
    );
    if (faultTrack) next.push(faultTrack + ":encoder");
    if (now - updated > stale) next.push("encoder:stale");
    for (const id of tracks) {
      let time = null;
      try {
        time = statSync(outputDir + "/" + id + "/index.m3u8").mtimeMs;
      } catch {
        /* missing before the first publication */
      }
      if (
        time === null
          ? expectManifest ||
            manifests[id] != null ||
            alarms.includes(id + ":stale")
          : now - time > stale
      )
        next.push(id + ":stale");
      manifests[id] = time;
    }
    for (const code of next)
      if (!alarms.includes(code)) record("alarm", { code });
    for (const code of alarms)
      if (!next.includes(code)) record("clear", { code });
    alarms = next;
    const failed = alarms.some(
      (code) => !code.startsWith("A:") && !code.startsWith("B:"),
    );
    const good = (id) => !failed && !readings[id].alarms.length;
    const preferred = initialized ? source : "A";
    const other = preferred === "A" ? "B" : "A";
    const choice =
      preferred === "slate" || good(preferred)
        ? preferred
        : good(other)
          ? other
          : "slate";
    if (!initialized || choice !== source) {
      record("automatic", { source: choice, previous: source });
      source = choice;
    }
    initialized = true;
  }
  function begin() {
    session = randomUUID();
    status = "running";
    source = "slate";
    initialized = false;
    updated = null;
    revision = 0;
    readings = {};
    manifests = {};
    previews = {};
    alarms = [];
    faultTrack = null;
    record("begin", {});
  }
  function end(failed = false) {
    status = failed ? "failed" : "ended";
    if (failed) {
      source = "slate";
      alarms = ["encoder:failed"];
    }
    previews = {};
    record(status, { source });
  }
  async function sample({ dir, index }) {
    if (status === "idle") begin();
    const result = await Promise.all(
      inputs.map((id) => inspect(dir + "/inputs/" + id + ".ts", clock)),
    );
    readings = Object.fromEntries(
      inputs.map((id, i) => [id, result[i].metrics]),
    );
    previews = Object.fromEntries(
      inputs.map((id, i) => [id, result[i].preview]),
    );
    outputDir = dir;
    expectManifest = index > 0;
    faultTrack = null;
    updated = clock();
    revision++;
    evaluate();
  }
  function switchTo(id) {
    evaluate();
    if (
      status !== "running" ||
      !initialized ||
      !inputs.concat("slate").includes(id) ||
      (id !== "slate" &&
        (readings[id].alarms.length ||
          alarms.some(
            (code) => !code.startsWith("A:") && !code.startsWith("B:"),
          )))
    )
      throw Error("unavailable");
    record("operator", { source: id, previous: source });
    source = id;
  }
  function snapshot() {
    evaluate();
    return {
      status,
      source,
      version,
      updated,
      revision,
      inputs: readings,
      alarms,
      history,
      manifests: Object.fromEntries(
        Object.entries(manifests).map(([id, t]) => [
          id,
          t === null ? null : Math.max(0, Math.round(clock() - t)),
        ]),
      ),
    };
  }
  function fault({ track }) {
    if (!tracks.includes(track)) throw Error("track");
    faultTrack = track;
    evaluate();
  }
  return {
    begin,
    end,
    sample,
    fault,
    select: () => {
      evaluate();
      return source;
    },
    snapshot,
    switchTo,
    preview: (id) => previews[id],
  };
}
export const control = createControl({ log: ".local/pp-tv/control.jsonl" });
const files = new Map([
  ["/control", "text/html; charset=utf-8"],
  ["/tv-locale.js", "text/javascript"],
  ["/control.js", "text/javascript"],
  ["/control.css", "text/css"],
]);
export async function controlRoute(req, res, c = control) {
  const path = pagePath(req);
  if (!path.startsWith("/control") && path !== "/tv-locale.js") return false;
  function send(code, body, type = "application/json") {
    res.writeHead(code, {
      "Content-Type": type,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
    return true;
  }
  const host = "127.0.0.1:" + req.socket.localPort;
  if (req.headers.host !== host) return send(403, { error: "host" });
  if (req.method === "POST") {
    if (req.headers.origin !== "http://" + host)
      return send(403, { error: "origin" });
    const match = /^\/control\/(A|B|slate)$/.exec(path);
    if (!match) return send(404, { error: "path" });
    if (req.headers["if-match"] !== c.snapshot().version)
      return send(409, { error: "stale" });
    try {
      c.switchTo(match[1]);
    } catch {
      return send(409, { error: "unavailable" });
    }
    return send(200, c.snapshot());
  }
  if (req.method !== "GET") return send(405, { error: "method" });
  if (path === "/control.json") return send(200, c.snapshot());
  if (files.has(path)) {
    const file = path === "/control" ? "control.html" : path.slice(1);
    return send(
      200,
      await readFile(new URL(file, import.meta.url)),
      files.get(path),
    );
  }
  const match = /^\/control\/([AB])\.webm$/.exec(path);
  if (match) {
    const data = c.preview(match[1]);
    if (
      !data ||
      c
        .snapshot()
        .alarms.some(
          (code) => code === "encoder:stale" || code === match[1] + ":stale",
        )
    )
      return send(503, { error: "unavailable" });
    return send(200, data, "video/webm");
  }
  return send(404, { error: "path" });
}
