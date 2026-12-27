import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { build } from "vite";
import { chromium } from "playwright";
import { randomBytes, randomUUID } from "node:crypto";
import {
  createHls,
  getSegment,
  signTimeline,
  verifyTimeline,
} from "../apps/api/stream/hls.ts";

// Browser fixture. Real FFmpeg segments and video, simulated decision receipts.
process.env.ISSUER_KEY = randomBytes(32).toString("hex");
const spot = readFileSync(".local/media/spot.webm");
const session = await createHls({ pre: spot, mid: spot, post: spot });
assert.equal(session.breaks.length, 3);
const bundle = await build({
  logLevel: "error",
  build: {
    write: false,
    rolldownOptions: { input: "fixture", output: { codeSplitting: false } },
  },
  plugins: [
    {
      name: "player-fixture",
      resolveId(id) {
        if (id === "fixture") return id;
      },
      load(id) {
        if (id === "fixture")
          return 'import {createElement} from "react";import {createRoot} from "react-dom/client";import {HlsPlayer} from "./apps/admin/stream/HlsPlayer.tsx";createRoot(document.body).render(createElement(HlsPlayer,{lab:true}));';
      },
    },
  ],
});
const b = await chromium.launch();
try {
  const p = await b.newPage();
  p.on("pageerror", (error) => console.error(error.message));
  let simulation = false;
  const events = [];
  await p.route("**/*", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<body><script type="module" src="/fixture.js"></script></body>',
      });
    if (path === "/media/film.webm") {
      // Mirror Express byte ranges so Chromium can seek within the fallback.
      const bytes = readFileSync(".local/media/film.webm");
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range ?? "");
      if (!range)
        return route.fulfill({ contentType: "video/webm", body: bytes });
      const start = Number(range[1]);
      const end = Math.min(
        Number(range[2] || bytes.length - 1),
        bytes.length - 1,
      );
      return route.fulfill({
        status: 206,
        contentType: "video/webm",
        headers: {
          "accept-ranges": "bytes",
          "content-range": `bytes ${start}-${end}/${bytes.length}`,
        },
        body: bytes.subarray(start, end + 1),
      });
    }
    if (path === "/fixture.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: bundle.output[0].code,
      });
    if (path === "/api/v1/stream/verify")
      return route.fulfill({
        json: { valid: verifyTimeline(req.postDataJSON()) },
      });
    if (path === "/api/v1/stream/hls") {
      const timeline = {
        ...session,
        session: randomUUID(),
        startedAt: Date.now(),
        breaks: session.breaks.map((slot) => ({
          ...slot,
          signed: {
            position: slot.position,
            context: { expires: Date.now() + 60000 },
          },
        })),
      };
      return route.fulfill({
        json: { ...timeline, signature: signTimeline(timeline) },
      });
    }
    if (path.startsWith("/hls/"))
      return route.fulfill({
        body: getSegment(path.slice(5)),
        contentType: "video/mp2t",
      });
    if (path.startsWith("/api/v1/decisions/")) {
      events.push([path.split("/").pop(), req.postDataJSON().position]);
      if (path.endsWith("/complete"))
        return route.fulfill({ json: { completed: true } });
      if (events.length === 1 && !simulation) return route.abort();
      return route.fulfill({
        json: { state: "spent", duplicate: events.length === 2 },
      });
    }
    return route.abort();
  });
  await p.goto("http://127.0.0.1:4322/");
  const lastCompletion = p.waitForResponse(
    (r) =>
      r.url().endsWith("/complete") &&
      r.request().postDataJSON().position === "post",
    { timeout: 45000 },
  );
  await p.getByText("Odtwórz").click();
  await p.locator("video").evaluate((v) => {
    v.playbackRate = 2;
  });
  await p.getByText("Koniec", { exact: true }).waitFor({ timeout: 42000 });
  assert.deepEqual(
    events.filter(([action]) => action !== "complete"),
    ["pre", "pre", "mid", "post"].map((pos) => ["confirm", pos]),
  );
  await lastCompletion;
  assert.deepEqual(
    events.filter(([action]) => action === "complete"),
    ["pre", "mid", "post"].map((pos) => ["complete", pos]),
  );
  console.log("SSAI fixture playback completed, 3 positions + 1 retry");
  simulation = true;
  events.length = 0;
  await p.evaluate(() => {
    window.receipts = [];
    window.addEventListener("pp:player", (e) => window.receipts.push(e.detail));
  });
  await p.getByLabel("Symuluj utratę odpowiedzi").check();
  await p.getByText("Odtwórz").click();
  await p.waitForFunction(
    () =>
      window.receipts.some(
        (e) => e.kind === "pre-roll" && e.message === "Duplikat · bez dopłaty",
      ),
    null,
    { timeout: 5000 },
  );
  await p.locator("video").evaluate((v) => {
    v.pause();
    v.currentTime = 13;
  });
  await p.waitForFunction(() => !document.querySelector("video").seeking);
  await p.clock.setFixedTime(new Date(Date.now() + 61000));
  await p.locator("video").evaluate((v) => {
    void v.play().catch(() => {});
  });
  await p.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return (
        v.currentSrc.endsWith("/media/film.webm") &&
        v.currentTime > 3 &&
        v.currentTime < 5 &&
        !v.paused
      );
    },
    null,
    { timeout: 4000 },
  );
  assert.deepEqual(events, [
    ["confirm", "pre"],
    ["confirm", "pre"],
    ["release", "mid"],
    ["release", "post"],
  ]);
  await p.locator("video").evaluate((v) => {
    v.playbackRate = 1;
    v.currentTime = 11.7;
  });
  await p.getByText("Koniec", { exact: true }).waitFor({ timeout: 3000 });
  const end = await p
    .locator("video")
    .evaluate((v) => ({ time: v.currentTime, paused: v.paused }));
  assert.ok(end.paused && end.time >= 12 && end.time < 12.5);
  console.log("WebM pilot stopped at", end.time);
} finally {
  await b.close();
}
