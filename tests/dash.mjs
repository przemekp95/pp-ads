import assert from "node:assert/strict";
import { chromium } from "playwright";

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route("**/api/v1/stream/break", (route) =>
    route.fulfill({ status: 503 }),
  );
  const segments = new Set();
  page.on("response", (response) => {
    if (response.ok() && response.url().endsWith(".m4s"))
      segments.add(response.url());
  });
  await page.goto(process.env.DASH_BASE ?? "http://127.0.0.1:4322/#hls");
  await page.getByRole("link", { name: "MPEG-DASH" }).click({ timeout: 3000 });
  await page.getByRole("button", { name: "Rozpocznij seans" }).click();
  await page.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
    null,
    { timeout: 10000 },
  );
  const video = page.locator("video").first();
  await video.evaluate((v) => v.play());
  await page.waitForFunction(
    () => document.querySelector("video").currentTime > 2.2,
  );
  assert.ok(
    await video.evaluate(
      (v) => v.videoWidth > 0 && Math.abs(v.duration - 90) < 0.2,
    ),
  );
  assert.ok(segments.size >= 3);
  await page.getByRole("link", { name: "HLS", exact: true }).click();
  assert.ok(page.url().endsWith("#hls"));
  await page.getByRole("link", { name: "MPEG-DASH" }).waitFor();
  console.log("DASH playback and HLS return", segments.size);
} finally {
  await browser.close();
}
