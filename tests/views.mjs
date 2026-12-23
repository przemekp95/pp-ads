import { chromium } from "playwright";
import assert from "node:assert/strict";
const b = await chromium.launch();
try {
  for (const width of [1440, 390, 320, 900]) {
    const p = await b.newPage({
      viewport: { width, height: 960 },
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(2000);
    await p.goto("http://127.0.0.1:4317");
    await p.locator("[data-spent]").waitFor();
    await p.getByLabel("Sesja").selectOption("B");
    await p.getByLabel("Budżet (zł)").fill("0.12");
    const video = await p.locator("video").elementHandle();
    for (const name of ["PP Stream", "PP Ads"]) {
      await p.getByRole("button", { name, exact: true }).press("Enter");
      await p
        .locator("button[aria-pressed=true]")
        .getByText(name, { exact: true })
        .waitFor();
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
      );
      assert.equal(
        await video.evaluate((v) => v === document.querySelector("video")),
        true,
      );
      await p.evaluate(() => document.fonts.ready);
      await p.screenshot({
        path: `.local/${name}-${width}.png`,
        fullPage: true,
      });
    }
    assert.equal(await p.getByLabel("Budżet (zł)").inputValue(), "0.12");
    assert.equal(await p.getByLabel("Sesja").inputValue(), "B");
    await p.close();
  }
} finally {
  await b.close();
}
