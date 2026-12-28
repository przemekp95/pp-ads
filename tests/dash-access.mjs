import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { chromium } from "playwright";
import { vastXml, vmapXml } from "../packages/contracts/vast.ts";

const origin = "http://127.0.0.1:4322";
const web = ".local/dash-web";
const html = readFileSync(web + "/index.html", "utf8").replace(
  "<head>",
  '<head><meta name="pp-service" content="stream">',
);
const choice = {
  fill: true,
  campaign: randomUUID(),
  spot: randomUUID(),
  version: 1,
};
const browser = await chromium.launch();
const segment = Promise.withResolvers();
try {
  const page = await browser.newPage({
    serviceWorkers: "block",
    viewport: { width: 1280, height: 800 },
  });
  page.setDefaultTimeout(9000);
  const rejected = [];
  page.on("pageerror", () => rejected.push("pageerror"));
  let held = false;
  let breaks = 0;
  let confirmations = 0;
  await page.context().route("**/*", async (route) => {
    const req = route.request();
    const { origin: host, pathname: path } = new URL(req.url());
    const send = (contentType, body) => route.fulfill({ contentType, body });
    if (host === origin && req.method() === "GET") {
      if (path === "/") return send("text/html", html);
      if (
        /^\/assets\/[\w-]+\.(js|css|woff2)$/.test(path) ||
        path === "/orbita.svg"
      )
        return route.fulfill({ path: web + path });
      if (/^\/media\/dash\/(film\.mpd|(?:init|\d+)\.m4s)$/.test(path)) {
        if (path === "/media/dash/2.m4s") {
          held = true;
          await segment.promise;
        }
        return send(
          path.endsWith("mpd") ? "application/dash+xml" : "video/mp4",
          readFileSync(".local" + path),
        );
      }
      if (path === "/api/stream/film")
        return route.fulfill({ json: { id: "orbita", title: "Orbita" } });
      if (path === "/api/v1/stream/vmap")
        return send("application/xml", vmapXml(45, 90));
    }
    if (host === origin && req.method() === "POST") {
      const body = req.postDataJSON();
      if (path === "/api/v1/stream/break") {
        breaks++;
        return route.fulfill({
          json: {
            context: {
              ...body,
              maxSeconds: 10,
              occurrence: randomUUID(),
              expires: Date.now() + 60000,
            },
          },
        });
      }
      if (path === "/api/v1/decisions") return route.fulfill({ json: choice });
      if (path === "/api/v1/decisions/vast")
        return send(
          "application/xml",
          vastXml(origin, body.context.occurrence, choice),
        );
      if (path === "/api/v1/decisions/media")
        return send("video/webm", readFileSync(".local/media/spot.webm"));
      if (/^\/api\/v1\/decisions\/(events|confirm|complete)$/.test(path)) {
        if (path.endsWith("/confirm")) confirmations++;
        return route.fulfill({ json: { state: "spent", completed: true } });
      }
    }
    rejected.push(
      host === origin ? path.split("/").slice(1, 5).join("/") : "external",
    );
    return route.abort();
  });
  const focused = (locator) =>
    locator.evaluate((el) => document.activeElement === el);
  async function tabTo(locator) {
    await locator.waitFor();
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press("Tab");
      if (await focused(locator)) return;
    }
    assert.fail("Unreachable keyboard target");
  }
  await page.goto(origin + "/#dash");
  const film = page.getByLabel("Orbita · MPEG-DASH", { exact: true });
  const ad = page.getByLabel("Reklama", { exact: true });
  const cta = page.getByRole("link", { name: "Otwórz reklamę" });
  const live = page.locator('.player [aria-live="polite"]');
  await tabTo(page.getByRole("button", { name: "Rozpocznij seans" }));
  await film.evaluate((v) => {
    v.addEventListener("waiting", () => {
      if (v.currentTime > 1) v.dataset.stall = "yes";
    });
    function frame(_, m) {
      v.dataset.frame = String(m.mediaTime);
      v.requestVideoFrameCallback(frame);
    }
    v.requestVideoFrameCallback(frame);
  });
  await page.keyboard.press("Enter");
  await cta.waitFor();
  assert.equal(await live.innerText(), "Reklama");
  assert.ok(await focused(ad));
  await page.keyboard.press("Space");
  await cta.waitFor({ state: "detached" });
  assert.ok(await ad.evaluate((v) => v.paused));
  await page.keyboard.press("Space");
  await cta.waitFor();
  await ad.evaluate((v) => {
    v.playbackRate = 3;
  });
  await film.waitFor();
  assert.equal(await live.innerText(), "Film · Orbita");
  assert.ok(await focused(film));
  await page.waitForFunction(
    () => document.querySelector("video").dataset.stall === "yes",
  );
  assert.ok(held);
  const before = await film.evaluate((v) => Number(v.dataset.frame));
  assert.ok(before > 1 && before < 2.1);
  segment.resolve();
  await page.waitForFunction(
    () => Number(document.querySelector("video").dataset.frame) > 2.5,
  );
  assert.ok(await focused(film));
  await page.keyboard.press("Space");
  await page.waitForFunction(() => document.querySelector("video").paused);
  const pausedAt = await film.evaluate((v) => v.currentTime);
  await page.keyboard.press("Space");
  await page.waitForFunction(
    (position) =>
      Number(document.querySelector("video").dataset.frame) > position + 1,
    pausedAt,
  );
  assert.equal(breaks, 1);
  assert.equal(confirmations, 1);
  assert.deepEqual(rejected, []);
  console.log(
    browser.version(),
    "DASH keyboard, spot label, focus, stall and recovery OK",
    before,
  );
} finally {
  segment.resolve();
  await browser.close();
}
