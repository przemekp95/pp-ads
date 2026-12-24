import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const server = await createServer({
  root: "apps/admin",
  cacheDir: "../../.local/players-vite",
  server: { host: "127.0.0.1", port: 0, watch: null },
});
const browser = await chromium.launch();
try {
  await server.listen();
  const { previewPlaylist } = await server.ssrLoadModule(
    "/stream/HlsPlayer.tsx",
  );
  const source = `#EXTM3U
#private?token=hidden
#EXTINF:2.000000,
/hls/${"a".repeat(64)}.ts
#EXT-X-DISCONTINUITY
#EXTINF:1.500000,
/hls/${"b".repeat(64)}.ts
#EXT-X-ENDLIST
`;
  assert.equal(
    previewPlaylist(source),
    `#EXTM3U
#EXTINF:2.000000,
[segment-1.ts]
#EXT-X-DISCONTINUITY
#EXTINF:1.500000,
[segment-2.ts]
#EXT-X-ENDLIST
`,
  );
  const { Rolls, HlsPlayer } = await server.ssrLoadModule("/stream/index.ts");
  for (const [component, label] of [
    [Rolls, "Start watching"],
    [HlsPlayer, "Play"],
  ]) {
    const markup = renderToStaticMarkup(
      createElement(component, { lab: true, lang: "en" }),
    );
    assert.ok(markup.includes(`aria-label="${label}"`), label);
    assert.match(markup, /Simulate response loss/);
    assert.match(markup, /Ready/);
  }
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 1280, height: 720 },
  ]) {
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(5000);
    await page.route("**/api/**", (route) => route.abort());
    await page.route("**/media/film.webm", (route) =>
      route.fulfill({ path: ".local/media/film.webm" }),
    );
    const token = crypto.randomUUID();
    const base = server.resolvedUrls.local[0];
    await page.route("**/api/decision", (route) =>
      route.fulfill({
        json: {
          xml: `<VAST version="4.3"><Impression>${base}api/impression/${token}</Impression><AdServingId>${token}</AdServingId><MediaFile>${base}media/spot.webm</MediaFile></VAST>`,
        },
      }),
    );
    await page.goto(`${base}#ads`);
    await page.getByText("Odtwórz", { exact: true }).click();
    const preview = await page.locator(".xml pre").textContent();
    assert.ok(!preview.includes(token), "reservation displayed");
    assert.match(preview, /VAST version="4.3"/);
    await page.goto("about:blank");
    for (const hash of ["rolls", "hls", "avod"]) {
      await page.goto(`${server.resolvedUrls.local[0]}#${hash}`);
      await page.locator(".player").waitFor();
      const start = page.locator(".player .screen button");
      assert.equal(await start.count(), 1, hash);
      assert.equal(await page.locator(".player button:visible").count(), 1);
      assert.equal(await page.locator(".player input").count(), 0);
      const box = await start.boundingBox();
      assert.ok(
        box.y >= 0 &&
          box.y + box.height <= viewport.height &&
          box.x >= 0 &&
          box.x + box.width <= viewport.width,
      );
      if (viewport.width === 390) {
        const poster = await page.locator(".screen").boundingBox();
        assert.ok(
          box.y > poster.y + poster.height * 0.62,
          "Keep Orbita title unobstructed",
        );
      }
      await start.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      assert.ok(await start.evaluate((el) => el.matches(":focus-visible")));
      await page.screenshot({
        path: `.local/players-${hash}-${viewport.width}.png`,
      });
      await page.keyboard.press(hash === "hls" ? "Space" : "Enter");
      await page.waitForFunction(
        () =>
          document.activeElement instanceof HTMLVideoElement &&
          document.activeElement.currentTime > 0.01 &&
          document.activeElement.controls &&
          !document.activeElement.paused,
      );
      assert.equal(await page.locator(".player button:visible").count(), 0);
      await page.locator("video:visible").evaluate((v) => {
        v.playbackRate = 16;
      });
      await start.waitFor({ timeout: 15000 });
      assert.ok(
        await start.evaluate((el) => el === document.activeElement),
        `${hash} replay focus`,
      );
      await page.goto("about:blank");
    }
    await page.close();
  }
} finally {
  await browser.close();
  await server.close();
}
