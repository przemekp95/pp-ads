import { chromium } from "playwright";
import assert from "node:assert/strict";
const ads = "http://127.0.0.1:4321/",
  stream = "http://127.0.0.1:4322/";
const browser = await chromium.launch();
try {
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
  ]) {
    const p = await browser.newPage({
      viewport: { width, height },
      reducedMotion: "reduce",
    });
    p.setDefaultTimeout(5000);
    const failures = [];
    p.on("response", (r) => {
      if (r.status() >= 400)
        failures.push(
          new URL(r.url()).pathname.split("/").slice(0, 3).join("/"),
        );
    });
    p.on("pageerror", (e) => failures.push(e.name));
    const btn = (name) =>
      p
        .getByRole("navigation", { name: "Widok" })
        .getByRole("button", { name, exact: true });
    async function check(url, selector) {
      await p.waitForURL(url);
      await p.locator(selector).first().waitFor();
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
        url,
      );
      if (process.env.PP_SCREEN === "1")
        await p.screenshot({
          path: ".local/nav-" + width + "-" + url.split("#")[1] + ".jpg",
          quality: 85,
        });
    }
    await p.goto(stream + "#rolls");
    await check(stream + "#rolls", ".screen button");
    assert.equal(await p.locator(".player input").count(), 0);
    await btn("PP Ads").press("Enter");
    await check(ads + "#ads", "[data-spent]");
    await p.reload();
    await check(ads + "#ads", "[data-spent]");
    await p.goBack();
    await check(stream + "#rolls", ".screen button");
    await p.goto(stream + "#campaigns");
    await check(ads + "#campaigns", 'input[type="password"]');
    await btn("Media").click();
    await check(stream + "#media", ".media-panel");
    await btn("PP Ads Lab").click();
    await check(stream + "#lab", ".lab video");
    for (const name of ["Hub", "Stream", "Ads"])
      await p.getByText(name + " online", { exact: true }).waitFor();
    await p.getByRole("link", { name: "SSAI", exact: true }).press("Enter");
    await check(stream + "#lab-hls", ".lab video");
    await p.reload();
    await check(stream + "#lab-hls", ".lab video");
    await p.goto(ads + "#hls");
    await check(stream + "#hls", ".screen button");
    await p.goto(stream + "#ads");
    await check(ads + "#ads", "[data-spent]");
    await btn("PP Stream").click();
    await check(stream + "#stream", ".screen button");
    assert.deepEqual(failures, []);
    await p.close();
    console.log("Ness navigation", width, "OK");
  }
} finally {
  await browser.close();
}
