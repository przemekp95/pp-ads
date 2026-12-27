import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, unlinkSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { controlRoute, createControl } from "./control.mjs";
import { approve } from "./schedule.mjs";
import { runPlayout } from "./playout.mjs";
mkdirSync(".local", { recursive: true });
const dir = mkdtempSync(".local/control-browser-");
const c = createControl({ log: dir + "/operator.jsonl" });
const server = createServer(async (req, res) => {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; frame-ancestors 'none'",
  );
  try {
    if (!(await controlRoute(req, res, c))) res.writeHead(404).end();
  } catch {
    res.writeHead(503).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 840 },
    recordVideo: { dir },
  });
  page.setDefaultTimeout(5000);
  const origin = "http://127.0.0.1:" + server.address().port;
  assert.equal((await page.goto(origin + "/control")).status(), 200);
  await page
    .locator("#status")
    .getByText("Oczekiwanie", { exact: false })
    .or(page.getByText("Oczekiwanie", { exact: false }))
    .first()
    .waitFor();
  const plan = approve({
    startMs: Math.ceil(Date.now() / 1000) * 1000,
    items: [{ asset: "studio", seconds: 120 }],
  });
  await runPlayout({
    dir,
    plan,
    maxSegments: 5,
    realtime: false,
    select: c.select,
    beforeSelect: async (sample) => {
      if (sample.index === 1) {
        unlinkSync(dir + "/inputs/A.ts");
        unlinkSync(dir + "/inputs/B.ts");
      }
      await c.sample(sample);
      if (sample.index === 0) {
        await page.waitForFunction(
          () =>
            [...document.querySelectorAll("video")].filter(
              (v) => v.currentTime > 0,
            ).length === 2,
        );
        await page.screenshot({ path: dir + "/desktop.jpg" });
        // The operator must be able to interrupt a slow status GET.
        const delayed = Promise.withResolvers();
        const releaseGet = Promise.withResolvers();
        const posted = Promise.withResolvers();
        const releasePost = Promise.withResolvers();
        await page.route(
          "**/control.json",
          async (route) => {
            delayed.resolve();
            await releaseGet.promise;
            await route.abort().catch(() => {});
          },
          { times: 1 },
        );
        await page.route(
          "**/control/B",
          async (route) => {
            posted.resolve();
            await releasePost.promise;
            await route.continue();
          },
          { times: 1 },
        );
        await delayed.promise;
        await page.locator("#B").focus();
        await page.keyboard.press("Enter");
        await Promise.race([posted.promise, page.waitForTimeout(600)]);
        const disabled = await page.locator("#B").isDisabled();
        releaseGet.resolve();
        releasePost.resolve();
        assert.equal(disabled, true);

        await page.waitForFunction(() =>
          document.querySelector("#status").textContent.includes("Wejście B"),
        );
        assert.equal(c.select(), "B");
      }
      if (sample.index === 1) {
        await page
          .getByText("Brak sygnału", { exact: false })
          .first()
          .waitFor();
        assert.equal(c.select(), "slate");
        assert.equal(await page.locator("#A").isDisabled(), true);
        await page.screenshot({ path: dir + "/alarm.jpg" });
      }
      if (sample.index === 2) {
        assert.equal(c.select(), "slate");
        await page.setViewportSize({ width: 375, height: 812 });
        await page.locator("#A").click();
        await page.waitForFunction(() =>
          document.querySelector("#status").textContent.includes("Wejście A"),
        );
        assert.equal(c.select(), "A");
        assert.ok(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
        await page.screenshot({ path: dir + "/mobile.jpg", fullPage: true });
      }
    },
  });
  await page.close();
  const rows = JSON.parse(readFileSync(dir + "/r1a/events.json", "utf8"));
  assert.deepEqual(
    rows.map((x) => x.source),
    ["B", "slate", "A", "A", "A"],
  );
  console.log(
    dir,
    browser.version(),
    rows.map((x) => x.source),
  );
} finally {
  await browser.close();
  server.close();
}
