// Real-time, single-host synthetic playout. Use the existing broadcast page and HLS defaults.
import { chromium } from "playwright";
import { createServer } from "node:http";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import assert from "node:assert/strict";
import { createControl } from "./control.mjs";
import { approve } from "./schedule.mjs";
import { runPlayout } from "./playout.mjs";
import { viewerTimings } from "./fast-times-model.mjs";

mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/fast-times-");
console.log(dir);
const c = createControl({ log: dir + "/operator.jsonl" });
const status = { runId: "probe", state: "running", events: [] };
const assets = new Map([
  ["/broadcast", ["infra/fast/broadcast.html", "text/html"]],
  ["/tv.css", ["infra/fast/tv.css", "text/css"]],
  ["/broadcast.js", ["infra/fast/broadcast.js", "application/javascript"]],
  [
    "/broadcast-model.mjs",
    ["infra/fast/broadcast-model.mjs", "application/javascript"],
  ],
  [
    "/hls.js",
    ["node_modules/hls.js/dist/hls.min.js", "application/javascript"],
  ],
]);
const server = createServer((req, res) => {
  if (req.method !== "GET") return res.writeHead(405).end();
  const send = (type, body) =>
    res
      .writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" })
      .end(body);
  if (req.url === "/playout/status")
    return send("application/json", JSON.stringify(status));
  const asset = assets.get(req.url);
  if (asset) return send(asset[1], readFileSync(asset[0]));
  const match = /^\/playout\/r1a\/(index\.m3u8|\d{1,2}\.ts)$/.exec(req.url);
  if (match)
    try {
      return send(
        match[1].endsWith(".ts")
          ? "video/mp2t"
          : "application/vnd.apple.mpegurl",
        readFileSync(`${dir}/r1a/${match[1]}`),
      );
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
  res.writeHead(404).end();
});
const browser = await chromium.launch();
try {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const page = await browser.newPage({
    viewport: { width: 1280, height: 1000 },
  });
  page.on("pageerror", (err) => console.error(err.message));
  await page.goto(`http://127.0.0.1:${server.address().port}/broadcast`);
  await page.locator("video").evaluate((v) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    window.framesSeen = [];
    function sample(now, frame) {
      ctx.drawImage(v, 40, 40, 1, 1, 0, 0, 1, 1);
      window.framesSeen.push({
        media: frame.mediaTime,
        display:
          performance.timeOrigin + Math.max(now, frame.expectedDisplayTime),
        rgb: Array.from(ctx.getImageData(0, 0, 1, 1).data).slice(0, 3),
      });
      v.requestVideoFrameCallback(sample);
    }
    v.requestVideoFrameCallback(sample);
  });
  const plan = approve({
    startMs: Math.ceil(Date.now() / 1000) * 1000 + 1000,
    items: [{ asset: "studio", seconds: 120 }],
  });
  const trials = [];
  // Four warmup segments. Hold each change until at least one full segment is emitted.
  const phases = ["A", "B", "B", "A", "slate", "slate", "A", "slate", "slate"];
  let injected;
  const phase = (index) =>
    index < 4 || index >= 31 ? 0 : (index - 4) % phases.length;
  await runPlayout({
    dir,
    plan,
    maxSegments: 33,
    beforeSelect: async (sample) => {
      const i = phase(sample.index);
      injected = Date.now();
      if (i === 1 || i === 4) unlinkSync(dir + "/inputs/A.ts");
      if (i === 3 || i === 4) unlinkSync(dir + "/inputs/B.ts");
      await c.sample(sample);
      if (i === 7) {
        injected = Date.now();
        unlinkSync(dir + "/inputs/B.ts");
      }
      if (i === 6 || [13, 22, 31].includes(sample.index)) {
        assert.equal(c.select(), "slate");
        injected = Date.now();
        c.switchTo("A");
      }
    },
    select: ({ track, index }) =>
      phase(index) === 7 && track === "r1a" ? "B" : c.select(),
    onFault: c.fault,
    onEvents: (rows) => {
      status.events = rows;
      const { index, track, source, issuedMs } = rows[0];
      assert.equal(track, "r1a");
      const i = phase(index);
      assert.equal(source, phases[i]);
      const fault =
        { 1: "A", 3: "B", 4: "both", 6: "return", 7: "encoder" }[i] ??
        ([13, 22, 31].includes(index) ? "return" : null);
      if (fault)
        trials.push({ index, fault, source, injected, published: issuedMs });
    },
  });
  c.end();
  status.state = "ended";
  await page.waitForFunction(
    () => document.querySelector("video").ended,
    null,
    { timeout: 18000 },
  );
  const frames = await page.evaluate(() => window.framesSeen);
  writeFileSync(dir + "/frames.json", JSON.stringify({ frames, trials }));
  assert.equal(trials.length, 18);
  const results = viewerTimings(trials, frames);
  const report = { browser: browser.version(), frames: frames.length, results };
  writeFileSync(dir + "/timings.json", JSON.stringify(report));
  console.log(
    report.browser,
    report.frames,
    results.map(({ fault, viewerMs }) => [fault, viewerMs]),
  );
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
