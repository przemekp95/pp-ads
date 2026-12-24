import { chromium } from "playwright";
import assert from "node:assert/strict";

// UI contract fixtures only. Playback and Oracle are checked by the Ness suite.
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 720 },
  });
  page.setDefaultTimeout(3000);
  let denied = true;
  await page.route("**/api/lab", (route) =>
    route.fulfill(
      denied
        ? { status: 403 }
        : {
            json: {
              ads: false,
              hub: true,
              stream: true,
              vast: { duration: "00:00:10", creatives: 1 },
            },
          },
    ),
  );
  await page.goto(`${process.env.LAB_URL ?? "http://127.0.0.1:4322"}/#lab`);
  await page.getByText("Lab jest niedostępny w tym profilu.").waitFor();
  assert.equal(await page.locator(".lab video").count(), 0);
  denied = false;
  await page.reload();
  await page.getByText("Ads offline").waitFor();
  await page.getByRole("link", { name: "SSAI" }).press("Enter");
  await page.waitForURL("**/#lab-hls");
  await page.getByRole("button", { name: "Odtwórz", exact: true }).waitFor();
  await page.evaluate(() => {
    for (const detail of [
      {
        kind: "HLS",
        message: "Playlista HLS",
        playlist: "#EXTM3U\n#EXTINF:2,\n/private?token=privateMarker",
      },
      {
        kind: "pre-roll",
        message: "Duplikat · bez dopłaty",
        traceId: "privateMarker",
        spentMicros: 20000,
        count: 1,
        reconciled: true,
      },
      { kind: "post-roll", message: "privateMarker" },
    ])
      window.dispatchEvent(new CustomEvent("pp:player", { detail }));
  });
  await page
    .getByText("pre-roll · Duplikat · bez dopłaty", { exact: true })
    .waitFor();
  const lab = page.locator(".lab");
  assert.match(await lab.innerText(), /1 seg.*2 s/);
  assert.doesNotMatch(await lab.innerHTML(), /privateMarker|token=/);
  assert.match(await lab.innerText(), /0,02 zł · uzgodniono/);
  const video = await lab.locator("video").elementHandle();
  await page.route("**/api/lab", (route) => route.fulfill({ status: 503 }));
  await page
    .getByRole("button", { name: "Ponów", exact: true })
    .waitFor({ timeout: 8000 });
  assert.equal(await video.evaluate((v) => v.isConnected), true);
  await page.route("**/api/v1/stream/hls", (route) => route.abort());
  await page.getByRole("button", { name: "Odtwórz", exact: true }).click();
  assert.doesNotMatch(await lab.innerText(), /0,02 zł|1 seg\.|Duplikat/);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 720 });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth),
      width,
    );
  }
} finally {
  await browser.close();
}
