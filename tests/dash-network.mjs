import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { build } from "vite";
import { vmapXml } from "../packages/contracts/vast.ts";
import { playback } from "./dash-network-model.mjs";
const dir = mkdtempSync(".local/dash-network-");
const media = process.argv[2] ?? ".local/media/dash";
const { output } = await build({
  logLevel: "error",
  build: {
    write: false,
    rolldownOptions: { input: "fixture", output: { codeSplitting: false } },
  },
  plugins: [
    {
      name: "network",
      resolveId(id) {
        if (id === "fixture") return id;
      },
      load(id) {
        if (id === "fixture")
          return 'import {createElement} from "react";import {createRoot} from "react-dom/client";import {DashPlayer} from "./apps/admin/stream/DashPlayer.tsx";createRoot(document.body).render(createElement(DashPlayer));';
      },
    },
  ],
});
const segments = new Set(),
  breaks = [],
  errors = [];
const server = createServer(async (req, res) => {
  const path = req.url;
  function send(type, data, status = 200) {
    res.writeHead(status, {
      "content-type": type,
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'self'; media-src 'self' blob:; style-src 'self' 'unsafe-inline'",
    });
    res.end(data);
  }
  if (path === "/")
    return send(
      "text/html;charset=utf-8",
      '<body><script type="module" src="/fixture.js"></script></body>',
    );
  if (path === "/fixture.js")
    return send("application/javascript", output[0].code);
  if (path === "/orbita.svg")
    return send("image/svg+xml", readFileSync("apps/admin/public/orbita.svg"));
  if (path === "/favicon.ico") return send("text/plain", "", 204);
  if (/^\/media\/dash\/(film\.mpd|(?:init|\d+)\.m4s)$/.test(path)) {
    if (path.endsWith(".m4s")) segments.add(path);
    return send(
      path.endsWith(".mpd") ? "application/dash+xml" : "video/mp4",
      readFileSync(join(media, path.split("/").at(-1))),
    );
  }
  if (path === "/api/v1/stream/vmap")
    return send("application/xml", vmapXml(45, 90));
  if (
    req.method === "POST" &&
    (path === "/api/v1/stream/break" || path === "/api/v1/decisions")
  ) {
    let raw = "";
    for await (const data of req) raw += data;
    const body = JSON.parse(raw);
    if (path.endsWith("/break"))
      return send("application/json", JSON.stringify({ context: body }), 201);
    breaks.push(body.context.placement);
    return send("application/json", '{"fill":false}', 201);
  }
  errors.push(path);
  send("text/plain", "", 404);
});
const browser = await chromium.launch({
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1"],
});
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage({ serviceWorkers: "block" });
  page.on("pageerror", (error) => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  const profile = {
    offline: false,
    latency: 50,
    downloadThroughput: 2500000,
    uploadThroughput: 2500000,
  };
  await cdp.send("Network.emulateNetworkConditions", profile);
  await page.goto(origin);
  const button = page.getByRole("button", { name: "Rozpocznij seans" });
  await button.focus({ timeout: 8000 });
  await page.evaluate(() => {
    const film = document.querySelector("video");
    window.events = [];
    window.rates = [];
    const mark = (e) => window.events.push([e, performance.now()]);
    document.addEventListener(
      "click",
      () => {
        mark("click");
        for (const e of [
          "playing",
          "waiting",
          "pause",
          "ended",
          "error",
          "seeking",
          "ratechange",
        ])
          film.addEventListener(e, () => {
            if (e === "ratechange") {
              window.rates.push([performance.now(), film.playbackRate]);
              if (
                film.playbackRate === 1 ||
                (!window.framesSeen && film.playbackRate === 0)
              )
                return;
            }
            mark(e);
          });
        function frame(_, info) {
          if (!film.paused) {
            if (!window.framesSeen) mark("frame");
            window.framesSeen = (window.framesSeen || 0) + 1;
            window.lastFrame = info.mediaTime;
          }
          film.requestVideoFrameCallback(frame);
        }
        film.requestVideoFrameCallback(frame);
      },
      { capture: true, once: true },
    );
  });
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.framesSeen > 0, null, {
    timeout: 10000,
  });
  console.log("first frame", await page.evaluate(() => window.events));
  await page
    .getByText("Koniec filmu", { exact: true })
    .waitFor({ timeout: 110000 });
  const data = await page.evaluate(() => ({
    events: window.events,
    rates: window.rates,
    lastFrame: window.lastFrame,
    frames: window.framesSeen,
    mpdMs: performance
      .getEntriesByType("resource")
      .find((r) => r.name.endsWith("film.mpd"))?.duration,
  }));
  console.log(data);
  const stats = playback(data.events);
  const evidence = {
    version: browser.version(),
    profile,
    breaks,
    segments: segments.size,
    errors,
    ...data,
    stats,
  };
  writeFileSync(join(dir, "playback.json"), JSON.stringify(evidence));
  console.log(dir, evidence);
  assert.deepEqual(errors, []);
  assert.deepEqual(breaks, ["pre-roll", "mid-roll", "post-roll"]);
  assert.equal(segments.size, 46);
  assert.ok(data.mpdMs >= 45 && data.lastFrame > 89 && data.frames > 2000);
  assert.ok(stats.startupMs <= 3000 && stats.ratio <= 0.01);
} finally {
  await browser.close();
  server.close();
}
