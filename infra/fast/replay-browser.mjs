import { pagePath } from "./page-path.mjs";
import { sanitize, verifyReplay } from "./replay-report.mjs";
import { createServer } from "node:http";
import { once } from "node:events";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync } from "node:fs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
import { makeReplayMedia } from "./replay-media.mjs";
import { createArchiveDemo } from "./archive-demo.mjs";
mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/replay-");
console.log(dir);
makeReplayMedia(dir);
const archive = await createArchiveDemo(dir);
const trace = [],
  plays = [],
  servers = [],
  origins = [];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const sources = Array.from({ length: 12 }, (_, i) =>
  sha(readFileSync(dir + "/" + i + ".ts")),
);
let outage = false;
for (const region of ["r1", "r2"]) {
  const server = createServer(async (req, res) => {
    const path = pagePath(req);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Access-Control-Allow-Origin", origins[0]);
    if (
      req.headers.host !== "127.0.0.1:" + server.address().port ||
      req.method !== "GET"
    )
      return res.writeHead(403).end();
    const files = {
      "/": "replay.html",
      "/tv-locale.js": "tv-locale.js",
      "/replay.js": "replay.js",
      "/tv.css": "tv.css",
    };
    if (
      Object.hasOwn(files, path) ||
      path === "/hls.js" ||
      path === "/origins"
    ) {
      const type =
        path === "/"
          ? "text/html; charset=utf-8"
          : path === "/origins"
            ? "application/json"
            : path === "/tv.css"
              ? "text/css"
              : "text/javascript";
      return res
        .writeHead(200, { "content-type": type })
        .end(
          path === "/origins"
            ? JSON.stringify(origins)
            : readFileSync(
                path === "/hls.js"
                  ? "node_modules/hls.js/dist/hls.min.js"
                  : "infra/fast/" + files[path],
              ),
        );
    }
    const event = { region, path, at: Date.now() };
    trace.push(event);
    res.on("finish", () => (event.status = res.statusCode));
    if (!path.startsWith("/archive/" + region + "/"))
      return res.writeHead(404).end();
    if (outage && path.endsWith(".ts")) {
      const index = Number(region.slice(1)) - 1;
      const peer = 1 - index;
      res.on("finish", () => {
        if (!servers[peer].listening) {
          servers[peer].listen(
            Number(new URL(origins[peer]).port),
            "127.0.0.1",
            () => {
              event.restartedPeer = Date.now();
            },
          );
        }
        if (path.endsWith("/" + index + ".ts")) {
          server.close();
          event.stopped = Date.now();
        }
      });
    }
    if (!(await archive(req, res))) res.writeHead(404).end();
  });
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  origins.push("http://127.0.0.1:" + server.address().port);
}
const browser = await chromium.launch();
const offsets = {
  live: 6000,
  start: 3600000,
  rewind: 5400000,
  catchup: 518400000,
};
async function trial(page, mode, region = "r1", fail = false) {
  const from = trace.length;
  outage = fail;
  await page.selectOption("select", region);
  const button = page.locator("#" + mode);
  await button.focus();
  await page.keyboard.press("Enter");
  try {
    await page.waitForFunction(
      (name) => window.result?.mode === name && window.result.done,
      mode,
      { timeout: 15000 },
    );
  } catch (e) {
    console.error(mode, region, "no playback result");
    throw e;
  }
  const result = await page.evaluate(() => window.result);
  const requests = trace.slice(from);
  plays.push({ ...result, region, requests });
  console.log(mode, region, result.frames, result.switches.length);
  assert.ok(!result.error, sanitize(result.error));
  const segments = requests.filter((r) => r.path.endsWith(".ts"));
  if (!Object.hasOwn(offsets, mode)) {
    assert.equal(result.denied, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].status, 403);
    return;
  }
  const session = result.sessions[0];
  assert.equal(session.anchorMs - session.startMs, offsets[mode]);
  assert.equal(session.anchorMs, session.nowMs);
  assert.ok(session.wallMs >= session.anchorMs);
  assert.ok(result.frames > 50 && result.lastTime > 5.8);
  assert.ok(result.captions.includes(session.programId));
  const index = Object.keys(offsets).indexOf(mode) * 3;
  assert.deepEqual(result.hashes, sources.slice(index, index + 3));
  assert.deepEqual(
    segments.filter((r) => r.status === 200).map((r) => r.region),
    fail ? ["r1", "r2", "r1"] : [region, region, region],
  );
  const stops = segments.filter((r) => r.stopped);
  assert.equal(stops.length, fail ? 2 : 0);
  assert.equal(segments.filter((r) => r.restartedPeer).length, stops.length);
  result.switches.forEach((s, i) => {
    s.outageMs = s.firstWallMs - stops[i].stopped;
    assert.ok(s.outageMs > 0 && s.outageMs <= 90000);
  });
  assert.equal(
    new Set(result.sessions.map((s) => s.decisionId)).size,
    fail ? 3 : 1,
  );
  assert.equal(result.switches.length, fail ? 2 : 0);
  for (const change of result.switches)
    assert.ok(change.firstFrameMs > 0 && change.firstFrameMs <= 90000);
}
function metrics() {
  const ok = plays.filter((p) => p.frames);
  const live = ok.filter((p) => p.mode === "live");
  const rto = ok.flatMap((p) => p.switches.map((s) => s.outageMs));
  const p95 = (values) =>
    values.sort((a, b) => a - b)[Math.ceil(0.95 * values.length) - 1];
  return {
    samples: live.length,
    liveStartupP95Ms: p95(live.map((p) => p.startupMs)),
    rebufferPercent:
      (100 * ok.reduce((sum, p) => sum + p.stallMs, 0)) / (6000 * ok.length),
    rto,
  };
}
try {
  for (const region of ["r1", "r2"]) {
    const context = await browser.newContext({
      recordVideo: { dir },
      viewport: { width: 960, height: 720 },
    });
    try {
      const page = await context.newPage();
      page.on("pageerror", (e) => console.error(sanitize(e.message)));
      await page.goto(origins[0]);
      if (region === "r1")
        for (const mode of ["live", "rewind", "catchup"])
          await trial(page, mode, region, true);
      for (const mode of [
        "live",
        "rewind",
        "start",
        "live",
        "catchup",
        "outside",
        "blocked",
        "expired",
      ])
        await trial(page, mode, region);
    } finally {
      await context.close();
    }
  }
  // Full matrix at normal speed takes > 60s, beyond the first ticket TTL.
  const ticket = plays[0].sessions[0];
  const url = new URL("0.ts", origins[0] + ticket.playlist);
  outage = false;
  const stale = await fetch(url);
  assert.equal(stale.status, 403);
  const renewed = await (await fetch(origins[0] + "/archive/r1/live")).json();
  assert.notEqual(sha(renewed.playlist), sha(ticket.playlist));
  const fresh = await fetch(new URL("0.ts", origins[0] + renewed.playlist));
  assert.equal(fresh.status, 200);
  assert.equal(sha(Buffer.from(await fresh.arrayBuffer())), sources[0]);
  const ids = plays.flatMap((p) => p.sessions.map((s) => s.decisionId));
  assert.equal(ids.length, new Set(ids).size);
  assert.equal(plays.flatMap((p) => p.switches).length, 6);
  verifyReplay({ plays, trace });
  console.log(browser.version(), plays.length, trace.length, metrics(), "PASS");
} finally {
  writeFileSync(
    dir + "/report.json",
    JSON.stringify(
      { browser: browser.version(), metrics: metrics(), sources, plays, trace },
      (key, value) => (key === "decisionId" ? sha(value) : sanitize(value)),
      2,
    ),
  );
  await browser.close();
  for (const s of servers) s.close();
}
