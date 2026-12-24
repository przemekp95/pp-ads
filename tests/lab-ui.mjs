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
              vast: {
                duration: "00:00:10",
                creatives: 1,
                xml: `<VAST version="4.3"><Ad><InLine><Impression>/private?token=privateMarker</Impression></InLine></Ad></VAST>`,
              },
            },
          },
    ),
  );
  await page.goto(`${process.env.LAB_URL ?? "http://127.0.0.1:4322"}/#lab`);
  await page.getByText("Lab jest niedostępny w tym profilu.").waitFor();
  assert.equal(await page.locator(".lab video").count(), 0);
  const english = page.getByRole("button", { name: "English", exact: true });
  assert.ok(
    await english.evaluate((el) => {
      const style = getComputedStyle(el);
      return style.color !== style.backgroundColor;
    }),
    "inactive locale must be legible",
  );
  await english.press("Enter");
  await page.getByText("Lab is unavailable in this profile.").waitFor();
  await page.getByRole("button", { name: "Polski" }).click();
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
  assert.match(await lab.innerText(), /1 emisja/);
  await lab.locator(".lab-vast summary").press("Enter");
  await lab.locator(".lab-hls summary").press("Enter");
  assert.match(
    await lab.locator(".lab-vast pre").innerText(),
    /<Impression>.*<\/Impression>/,
  );
  assert.match(
    await lab.locator(".lab-hls pre").innerText(),
    /#EXTM3U\n#EXTINF:2,/,
  );
  assert.equal(await lab.locator('li[data-kind="duplicate"]').count(), 1);
  await english.click();
  await page.getByRole("navigation", { name: "View" }).waitFor();
  assert.match(await lab.innerText(), /1 segment · 2 s/);
  assert.match(await lab.innerText(), /1 impression · 0.02 PLN/);
  assert.match(await lab.innerText(), /Duplicate/);
  await page.setViewportSize({ width: 390, height: 720 });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth),
    390,
  );
  assert.equal(await page.locator("html").getAttribute("lang"), "en");
  await page
    .getByRole("complementary", { name: "Playback diagnostics" })
    .waitFor();
  assert.doesNotMatch(await lab.innerHTML(), /privateMarker|token=/);
  await page.getByRole("button", { name: "Polski" }).click();
  for (const [count, noun] of [
    [2, "emisje"],
    [5, "emisji"],
    [12, "emisji"],
    [22, "emisje"],
  ]) {
    await page.evaluate(
      (count) =>
        window.dispatchEvent(
          new CustomEvent("pp:player", {
            detail: {
              kind: "pre-roll",
              message: "Zaksięgowano",
              count,
              spentMicros: 20000,
              reconciled: true,
            },
          }),
        ),
      count,
    );
    await lab.getByText(new RegExp(`${count} ${noun} ·`)).waitFor();
  }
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
