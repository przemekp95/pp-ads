import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { build } from "vite";
import { chromium } from "playwright";
import { randomUUID } from "node:crypto";
import { vmapXml, vastXml } from "../packages/contracts/vast.ts";
const bundle = await build({
  logLevel: "error",
  build: {
    write: false,
    rolldownOptions: { input: "fixture", output: { codeSplitting: false } },
  },
  plugins: [
    {
      name: "player-fixture",
      resolveId(id) {
        if (id === "fixture") return id;
      },
      load(id) {
        if (id === "fixture")
          return 'import {createElement} from "react";import {createRoot} from "react-dom/client";import {DashPlayer} from "./apps/admin/stream/DashPlayer.tsx";createRoot(document.body).render(createElement(DashPlayer));';
      },
    },
  ],
});
const browser = await chromium.launch();
try {
  const p = await browser.newPage();
  p.setDefaultTimeout(8000);
  const origin = "http://127.0.0.1:4322";
  const selected = {
    fill: true,
    campaign: randomUUID(),
    spot: randomUUID(),
    version: 1,
  };
  const breaks = [],
    events = [];
  let outage = false;
  await p.route("**/*", (route) => {
    const r = route.request(),
      path = new URL(r.url()).pathname;
    if (path === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<body><script type="module" src="/fixture.js"></script></body>',
      });
    if (path === "/fixture.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: bundle.output[0].code,
      });
    if (/^\/media\/dash\/(film\.mpd|(?:init|\d+)\.m4s)$/.test(path))
      return route.fulfill({
        body: readFileSync(".local" + path),
        contentType: path.endsWith("mpd")
          ? "application/dash+xml"
          : "video/mp4",
      });
    if (path.endsWith("/vmap")) return route.fulfill({ body: vmapXml(45, 90) });
    if (r.method() !== "POST") return route.fulfill({ status: 404 });
    const { context, event, session, placement, evidence } = r.postDataJSON();
    if (path.endsWith("/break")) {
      breaks.push(placement);
      return route.fulfill({
        json: {
          context: {
            placement,
            evidence,
            session,
            maxSeconds: 10,
            occurrence: randomUUID(),
            expires: Date.now() + 60000,
          },
        },
      });
    }
    if (path.endsWith("/decisions"))
      return outage
        ? route.fulfill({ status: 503 })
        : route.fulfill({ json: selected });
    if (path.endsWith("/vast"))
      return route.fulfill({
        body: vastXml(origin, context.occurrence, selected),
      });
    if (path.endsWith("/media"))
      return route.fulfill({
        contentType: "video/webm",
        body: readFileSync(".local/media/spot.webm"),
      });
    events.push([context.placement, event?.type]);
    return route.fulfill({ json: { state: "spent", completed: true } });
  });
  await p.goto(origin);
  const start = p.getByRole("button", { name: "Rozpocznij seans" });
  const cta = p.getByRole("link", { name: "Otwórz reklamę" });
  const film = p.locator("video").first(),
    spot = p.locator("video").last();
  await start.focus();
  await p.keyboard.press("Enter");
  await cta.waitFor();
  await spot.evaluate((v) => v.pause());
  await cta.waitFor({ state: "hidden" });
  await spot.evaluate((v) => {
    v.playbackRate = 4;
    return v.play();
  });
  await cta.evaluate((a) => a.click());
  await cta.focus();
  await p.keyboard.press("Enter");

  async function seek(seconds) {
    await p.waitForFunction(
      () => !document.querySelector("video").paused,
      null,
      { timeout: 10000 },
    );
    await film.evaluate((v, t) => {
      v.currentTime = t;
    }, seconds);
  }
  const midConfirmation = p.waitForResponse(
    (r) =>
      r.url().endsWith("/confirm") &&
      r.request().postDataJSON().context.placement === "mid-roll",
  );
  await seek(44);
  await cta.waitFor();

  await midConfirmation;
  await p.reload();

  await start.click();
  await p.waitForFunction(
    () => document.querySelector("video").currentTime >= 45,
  );
  await seek(89);
  await cta.waitFor();
  await spot.evaluate((v) => {
    v.playbackRate = 4;
  });
  await start.waitFor();
  await p.waitForTimeout(300);
  assert.deepEqual(breaks, ["pre-roll", "mid-roll", "post-roll"]);
  assert.deepEqual(
    events.filter((e) => e[1] === "first-frame").map((e) => e[0]),
    breaks,
  );
  assert.deepEqual(
    events.filter((e) => e[1] === "click"),
    [["pre-roll", "click"]],
  );
  assert.deepEqual(
    events.filter((e) => e[1] === "complete"),
    [
      ["pre-roll", "complete"],
      ["post-roll", "complete"],
    ],
  );
  outage = true;
  await start.click();
  await seek(50);
  outage = false;
  await seek(89);
  await cta.waitFor();
  assert.deepEqual(breaks.slice(3), ["pre-roll", "post-roll"]);
  console.log(
    "DASH CSAI keyboard, pause, resume, seek, outage and recovery OK",
  );
} finally {
  await browser.close();
}
