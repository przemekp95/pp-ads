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
  for (let run = 1; run <= 3; run++) {
    const page = await browser.newPage();
    const segments = [],
      receipts = [];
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
    await page.getByText("Koniec", { exact: true }).waitFor({ timeout: 47000 });
    const metrics = await page.locator("video").evaluate((v) => {
      const quality = v.getVideoPlaybackQuality();
      return {
        ...window.qoe,
        seconds: v.currentTime,
        rate: v.playbackRate,
        frames: quality.totalVideoFrames,
        dropped: quality.droppedVideoFrames,
      };
    });
    console.log(
      JSON.stringify({
        run,
        ...metrics,
        segments: segments.length,
        confirmed: receipts.length,
      }),
    );
    assert.equal(metrics.rate, 1);
    assert.ok(
      metrics.startupMs > 0 &&
        metrics.seconds >= 41.9 &&
        metrics.frames - metrics.dropped > 990,
    );
    assert.equal(metrics.errors, 0);
    assert.equal(segments.length, 21);
    assert.ok(segments.every((s) => s === 200));
    assert.deepEqual(
      receipts.map((r) => r.request().postDataJSON().context.placement),
      ["pre-roll", "mid-roll", "post-roll"],
    );
    for (const r of receipts) {
      const result = await r.json();
      assert.ok(
        result.state === "spent" &&
          result.reconciled === true &&
          result.duplicate === false,
      );
    }
    await page.close();
  }
} finally {
  await browser.close();
}
