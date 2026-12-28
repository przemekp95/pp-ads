import assert from "node:assert/strict";
import { chromium } from "playwright";

import { observe, checkFilm } from "./presented.mjs";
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
  const video = page.locator("video").first();
  await page.getByRole("button", { name: "Rozpocznij seans" }).waitFor();
  const dash = await video.evaluateHandle(observe);
  await page.getByRole("button", { name: "Rozpocznij seans" }).click();
  await page.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
    null,
    { timeout: 10000 },
  );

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
  console.log(
    "DASH playback",
    segments.size,
    checkFilm(await dash.jsonValue()),
  );
  await page.route("**/api/v1/stream/hls", (route) =>
    route.fulfill({ status: 503 }),
  );
  await page.getByRole("link", { name: "HLS", exact: true }).click();
  assert.ok(page.url().endsWith("#hls"));
  await page.getByRole("link", { name: "MPEG-DASH" }).waitFor();
  const play = page.getByRole("button", { name: "Odtwórz", exact: true });
  await play.waitFor();
  const hls = await video.evaluateHandle(observe);
  const playlist = page.waitForResponse(
    (r) => r.ok() && r.url().endsWith("/stream/film.m3u8"),
  );
  await play.click();
  await playlist;
  await page.waitForFunction(
    () => document.querySelector("video")?.currentTime > 2.5,
  );
  assert.ok(
    await video.evaluate(
      (v) =>
        Math.abs(v.duration - 12) < 0.2 && v.webkitAudioDecodedByteCount > 0,
    ),
  );
  const chunks = [...segments].filter((s) =>
    new URL(s).pathname.startsWith("/hls/"),
  );
  assert.ok(chunks.length >= 2);
  console.log("HLS return", chunks.length, checkFilm(await hls.jsonValue()));
} finally {
  await browser.close();
}
