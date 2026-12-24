import { confirmed } from "./confirm.mjs";
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const dir = process.argv[2];
assert.match(dir, /^\.local\/ness\.[a-zA-Z0-9]{6}$/);
for (const role of ["ads", "stream"]) {
  const env = readFileSync(`${dir}/${role}.env`, "utf8");
  assert.ok(
    env.includes("PP_PROOF=1\n") &&
      env.includes("PP_DB_CONNECT=127.0.0.1:1521/FREEPDB1\n"),
  );
}
const browser = await chromium.launch();
try {
  assert.notEqual(process.argv[3], "--endurance", "Long runs disabled");
  const runs = 3;
  const start = Number(process.argv[4] ?? 1);
  assert.ok(Number.isInteger(start) && start >= 1 && start <= runs);
  let failures = 0;
  for (let run = start; run <= runs; run++) {
    const page = await browser.newPage();
    const started = Date.now();
    const segments = [],
      receipts = [];
    let metrics;
    try {
      page.on("response", (response) => {
        const { pathname } = new URL(response.url());
        if (pathname.startsWith("/hls/")) segments.push(response.status());
        if (pathname.endsWith("/confirm")) receipts.push(response);
      });
      await page.goto("http://127.0.0.1:4322/#hls");
      await page.locator("video").evaluate((v) => {
        const q = { startupMs: null, stalls: 0, stallMs: 0, errors: 0 };
        window.qoe = q;
        let start, waiting;
        document.addEventListener(
          "click",
          () => {
            start = performance.now();
            v.requestVideoFrameCallback(() => {
              q.startupMs = Math.round(performance.now() - start);
            });
          },
          { capture: true, once: true },
        );
        v.addEventListener("waiting", () => {
          if (q.startupMs !== null && !waiting) waiting = performance.now();
        });
        v.addEventListener("playing", () => {
          if (waiting) {
            q.stalls++;
            q.stallMs += Math.round(performance.now() - waiting);
            waiting = null;
          }
        });
        v.addEventListener("error", () => q.errors++);
      });
      await page.getByRole("button", { name: "Odtwórz", exact: true }).click();
      await page
        .getByText("Koniec", { exact: true })
        .waitFor({ timeout: 47000 });
      metrics = await page.locator("video").evaluate((v) => {
        const quality = v.getVideoPlaybackQuality();
        return {
          ...window.qoe,
          seconds: v.currentTime,
          rate: v.playbackRate,
          frames: quality.totalVideoFrames,
          dropped: quality.droppedVideoFrames,
        };
      });
      assert.equal(metrics.rate, 1);
      assert.ok(
        metrics.startupMs > 0 &&
          metrics.seconds >= 41.9 &&
          metrics.frames - metrics.dropped > 990,
      );
      assert.equal(metrics.errors, 0);
      assert.equal(segments.length, 21);
      assert.ok(segments.every((s) => s === 200));
      const count = await confirmed(receipts);
      console.log(
        JSON.stringify({
          run,
          started,
          finished: Date.now(),
          ...metrics,
          segments: segments.length,
          confirmed: count,
          responses: receipts.length,
        }),
      );
    } catch (error) {
      failures++;
      console.log(
        JSON.stringify({
          run,
          started,
          finished: Date.now(),
          ...metrics,
          segments: segments.length,
          responses: receipts.length,
          failure: error.name,
        }),
      );
    } finally {
      await page.close();
    }
  }
  assert.equal(failures, 0);
} finally {
  await browser.close();
}
