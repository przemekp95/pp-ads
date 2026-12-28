import assert from "node:assert/strict";
import { chromium } from "playwright";

const ads = "http://127.0.0.1:4321";
const stream = "http://127.0.0.1:4322";
const browser = await chromium.launch();
try {
  for (const width of [1280, 390]) {
    const p = await browser.newPage({
      viewport: { width, height: 844 },
      reducedMotion: "reduce",
      serviceWorkers: "block",
    });
    p.setDefaultTimeout(7500);
    const failures = [];
    // Only read operations. Even an unintended play action must not reach decisions.
    await p.route("**/*", (route) => {
      const req = route.request();
      const { origin, pathname } = new URL(req.url());
      const read =
        req.method() === "GET" &&
        (!pathname.startsWith("/api/") ||
          [
            "/api/lab",
            "/api/campaign",
            "/api/report",
            "/api/stream/film",
          ].includes(pathname));
      const catalog =
        origin === stream &&
        pathname === "/api/v1/vod/catalog" &&
        req.method() === "POST";
      if ([ads, stream].includes(origin) && (read || catalog))
        return route.continue();
      failures.push("unexpected request");
      return route.abort();
    });
    p.on("pageerror", (err) => failures.push(err.name));
    p.on("response", (response) => {
      if (response.status() >= 400) failures.push("HTTP " + response.status());
    });
    const button = (name) => p.getByRole("button", { name, exact: true });
    const link = (name) => p.getByRole("link", { name, exact: true });
    const nav = (name) =>
      p.locator("header nav").getByRole("button", { name, exact: true });
    const heading = (name) =>
      p.getByRole("heading", { level: 1, name, exact: true });
    async function check(hash, active, title, content, en = false) {
      const origin = ["ads", "campaigns"].includes(hash) ? ads : stream;
      await p.waitForURL(origin + "/#" + hash);
      await heading(title).waitFor();
      await content.first().waitFor();
      await p.locator('html[lang="' + (en ? "en" : "pl") + '"]').waitFor();
      await p
        .getByRole("navigation", { name: en ? "View" : "Widok", exact: true })
        .waitFor();
      assert.equal(await nav(active).getAttribute("aria-pressed"), "true");
      assert.equal(
        await p.locator('header nav [aria-pressed="true"]').count(),
        1,
      );
      await p.evaluate(() => document.fonts.ready.then(() => undefined));
      assert.equal(
        await p.evaluate(() => document.documentElement.scrollWidth),
        width,
        hash,
      );
      assert.deepEqual(failures, [], hash);
    }
    const studio = () =>
      check("ads", "PP Ads", "Studio kampanii", p.locator("[data-spent]"));
    const film = async (hash, marker) => {
      await check(hash, "PP Stream", "Orbita", p.locator(".screen button"));
      await marker.first().waitFor({ state: "attached" });
      assert.equal(await p.locator(".player input").count(), 0);
    };
    const rolls = p.getByText("CSAI · trzy przerwy", { exact: true });
    await p.goto(stream + "/#ads");
    await studio();
    await nav("PP Stream").press("Enter");
    await film("stream", rolls);
    await link("CSAI HLS").click();
    await film("csai", p.getByText("Fragment filmu", { exact: false }));
    await link("MPEG-DASH").click();
    await film("dash", p.locator('video[aria-label="Orbita · MPEG-DASH"]'));
    await link("HLS").press("Enter");
    await film("hls", p.getByText("SSAI · HLS", { exact: true }));
    await link("Cały film").click();
    await film("rolls", rolls);
    await p.goto(ads + "/#avod");
    await film("avod", p.getByText("AVOD · Pre-roll", { exact: true }));
    await nav("PP Ads").press("Enter");
    await studio();
    await p.goBack();
    await film("avod", p.getByText("AVOD · Pre-roll", { exact: true }));
    await p.goto(stream + "/#campaigns");
    await check(
      "campaigns",
      "Kampanie",
      "Kampanie własne",
      p.locator('input[type="password"]'),
    );
    await nav("Media").click();
    await check(
      "media",
      "Media",
      "Biblioteka mediów",
      p.getByLabel("Token lokalny", { exact: true }),
    );
    const catalog = p.waitForResponse(
      (r) => r.url() === stream + "/api/v1/vod/catalog",
    );
    await nav("VOD").click();
    const response = await catalog;
    assert.ok(response.ok(), "VOD catalog");
    assert.ok(Array.isArray((await response.json()).items));
    await check("vod", "VOD", "Katalog VOD", p.getByLabel("Film lub seria"));
    await nav("PP Ads Lab").click();
    async function lab(hash, mode, start, en) {
      await check(hash, "PP Ads Lab", "PP Ads Lab", button(start), en);
      await p
        .getByRole("complementary", {
          name: en ? "Playback diagnostics" : "Diagnostyka seansu",
        })
        .waitFor();
      for (const service of ["Ads", "Stream", "Hub"])
        await p.getByText(service + " online", { exact: true }).waitFor();
      assert.equal(await link(mode).getAttribute("aria-current"), "page");
      assert.equal(
        await button(en ? "English" : "Polski").getAttribute("aria-pressed"),
        "true",
      );
      if (en) {
        await nav("Campaigns").waitFor();
        await p.getByText("Event timeline", { exact: true }).waitFor();
        await p
          .getByText("No spending confirmation", { exact: true })
          .waitFor();
        assert.doesNotMatch(
          await p.locator(".app").innerText(),
          /[ąćęłńóśźż]|\b(Kampanie|Reklama|Gotowy|Uruchom|Brak|seans|przerwy)\b/iu,
        );
      }
    }
    await lab("lab", "CSAI", "Rozpocznij seans", false);
    await button("English").press("Enter");
    await lab("lab", "CSAI", "Start watching", true);
    await p.locator(".lab-vast summary").press("Enter");
    const xml = await p.locator(".lab-vast pre").innerText();
    assert.ok(
      xml.includes("<VAST") &&
        xml.includes("<Impression>") &&
        !/https?:|token=|signature=/i.test(xml),
      "redacted VAST",
    );
    await link("SSAI").press("Enter");
    await lab("lab-hls", "SSAI", "Play", true);
    await p.reload();
    await lab("lab-hls", "SSAI", "Play", true);
    await link("Google IMA").click();
    await lab("lab-ima", "Google IMA", "GAM · test redirect error", true);
    await p.getByText(/Starting contacts Google/).waitFor();
    assert.equal(await p.locator("iframe").count(), 0);
    await link("CSAI").click();
    await button("Polski").click();
    await lab("lab", "CSAI", "Rozpocznij seans", false);
    await p.reload();
    await lab("lab", "CSAI", "Rozpocznij seans", false);
    await p.close();
    assert.deepEqual(failures, []);
    console.log("Demo UI", width, "13 routes, Lab PL/EN, read-only OK");
  }
} finally {
  await browser.close();
}
