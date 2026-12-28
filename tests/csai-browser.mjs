// Real HLS and Chromium. Local synthetic decision and receipt server for fault injection.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import {
  createHlsFilm,
  createAdaptiveHls,
  createHlsSpot,
  getSegment,
} from "../apps/api/stream/hls.ts";
import { vastXml, vmapXml } from "../packages/contracts/vast.ts";

const web = process.argv[2] === "dash" ? ".local/dash-web" : ".local/csai-web";
const spot = await createHlsSpot(await readFile(".local/media/spot.webm"));
const movie = await createHlsFilm();
const ad = await readFile(".local/media/spot.webm");
const stitched = await createAdaptiveHls({ pre: ad, mid: ad, post: ad });
const choice = {
  fill: true,
  campaign: randomUUID(),
  spot: randomUUID(),
  version: 1,
};
const server = createServer(async (req, res) => {
  const path = req.url;
  const send = (type, body) => {
    res.setHeader("content-type", type);
    res.end(body);
  };
  const json = (data) => send("application/json", JSON.stringify(data));
  if (path === "/")
    return send(
      "text/html",
      (await readFile(web + "/index.html", "utf8")).replace(
        "<head>",
        '<head><meta name="pp-service" content="stream">',
      ),
    );
  if (/^\/assets\/[\w.-]+$/.test(path))
    return send(
      path.endsWith(".js") ? "text/javascript" : "text/css",
      await readFile(web + path),
    );
  if (/^(\/hls|\/cmaf)\//.test(path))
    return send(
      path.endsWith("m3u8")
        ? "application/vnd.apple.mpegurl"
        : path.endsWith("vtt")
          ? "text/vtt"
          : "video/mp4",
      getSegment(path.split("/").pop()),
    );
  if (path.endsWith("/film.m3u8"))
    return send("application/vnd.apple.mpegurl", movie);
  if (path.endsWith("/vmap/hls"))
    return send("application/xml", vmapXml(6, 12));
  if (req.method !== "POST") {
    res.writeHead(404);
    res.end();
    return;
  }
  let text = "";
  for await (const chunk of req) text += chunk;
  const body = JSON.parse(text);
  if (path.endsWith("/stream/hls"))
    return json({
      ...stitched,
      breaks: stitched.breaks.map((slot) => ({
        ...slot,
        signed: {
          context: {
            placement: slot.position + "-roll",
            evidence: "ssai",
            maxSeconds: 10,
            ssaiOffset: slot.start,
            expires: Date.now() + 150000,
          },
        },
      })),
    });
  if (path.endsWith("/stream/verify")) return json({ valid: true });
  if (path.endsWith("/break"))
    return json({
      context: {
        ...body,
        maxSeconds: 10,
        occurrence: randomUUID(),
        expires: Date.now() + 60000,
      },
    });
  if (path.endsWith("/decisions")) return json(choice);
  if (path.endsWith("/vast"))
    return send(
      "application/xml",
      vastXml(origin, body.context.occurrence, choice),
    );
  if (path.endsWith("/spot")) return json({ playlist: spot });
  return json({ state: "spent", completed: true });
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = "http://127.0.0.1:" + server.address().port;
const browser = await chromium.launch();
try {
  const shared = await browser.newContext();
  const tabs = await Promise.all([shared.newPage(), shared.newPage()]);
  const sessions = await Promise.all(
    tabs.map(async (page) => {
      await page.goto(origin + "/#csai");
      const charged = page.waitForRequest((r) => r.url().endsWith("/confirm"), {
        timeout: 10000,
      });
      await page.getByRole("button", { name: "Rozpocznij seans" }).click();
      const body = (await charged).postDataJSON();
      assert.equal(body.event.mode, "csai");
      assert.equal(body.context.placement, "pre-roll");
      return body.context.session;
    }),
  );
  assert.equal(new Set(sessions).size, 2);
  console.log("same context, two distinct CSAI sessions");
  await shared.close();
  for (const fault of [
    "none",
    "paused",
    "resume",
    "disconnect",
    "no-frames",
    "autoplay",
    "timeout",
    "seek",
    "rewind",
    "close",
    "blocked",
    "bad-xml",
  ]) {
    const page = await browser.newPage();
    const calls = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().includes("/api/v1/"))
        calls.push([r.url().split("/").pop(), r.postDataJSON()]);
    });
    page.on("pageerror", (e) => console.log(e.message));
    await page.goto(origin + "/#csai");
    await page.evaluate((f) => {
      const native = HTMLVideoElement.prototype.play;
      if (f === "no-frames")
        document.querySelector(
          'video[aria-label="Reklama"]',
        ).requestVideoFrameCallback = undefined;
      if (f === "autoplay")
        HTMLVideoElement.prototype.play = function () {
          return this.ariaLabel === "Reklama"
            ? Promise.reject(Error("blocked"))
            : native.call(this);
        };
      let starts = 0;
      document.addEventListener(
        "playing",
        (e) => {
          const v = e.target;
          v.playbackRate = 8;
          if (v.ariaLabel !== "Orbita") return;
          starts++;
          if (f === "seek" && starts === 1) v.currentTime = 8;
          if (f === "rewind" && starts === 2) v.currentTime = 2;
        },
        true,
      );
    }, fault);
    if (fault === "timeout")
      await page.route("**/decisions/vast", (r) => {
        if (r.request().postDataJSON().context.placement === "pre-roll") return;
        return r.continue();
      });
    if (fault === "bad-xml")
      await page.route("**/decisions/vast", (r) =>
        r.fulfill({ body: "<VAST/>", contentType: "application/xml" }),
      );
    if (fault === "disconnect")
      await page.route("**/api/v1/decisions", (r) =>
        r.request().postDataJSON().context.placement === "mid-roll"
          ? r.abort("connectionreset")
          : r.continue(),
      );
    if (fault === "blocked")
      await page.route("**/stream/spot", (r) => r.abort());
    await page.getByRole("button", { name: "Rozpocznij seans" }).click();
    if (fault === "resume") {
      await page.waitForFunction(
        () => document.querySelector("video")?.currentTime > 2,
      );
      await page.reload();
      await page.getByRole("button", { name: "Rozpocznij seans" }).click();
      await page.waitForFunction(
        () =>
          !document.querySelector("video")?.paused &&
          document.querySelector("video").readyState >= 2,
      );
      const position = await page
        .locator("video")
        .first()
        .evaluate((v) => v.currentTime);
      assert.ok(
        position >= 1.5 && position < 6,
        "resume outside programme position " + position,
      );
      await page.evaluate(() => {
        for (const video of document.querySelectorAll("video"))
          video.defaultPlaybackRate = video.playbackRate = 4;
      });
    }
    if (fault === "paused") {
      const v = page.getByLabel("Reklama");
      await page.waitForFunction(
        () => document.querySelector('[aria-label="Reklama"]').currentTime > 1,
      );
      const frozen = await v.evaluate((v) => {
        v.pause();
        return v.currentTime;
      });
      await page.waitForTimeout(3600);
      assert.equal(
        await page.getByRole("link", { name: "Otwórz reklamę" }).isVisible(),
        false,
      );
      assert.equal(await v.evaluate((v) => v.currentTime), frozen);
      await v.evaluate((v) => v.play());
    }
    if (fault === "close")
      await page.waitForFunction(
        () => document.querySelector("video")?.currentTime > 2,
      );
    else
      await page
        .getByText("Koniec filmu", { exact: true })
        .waitFor({ timeout: 18000 });
    const charges = calls
      .filter(([op]) => op === "confirm")
      .map(([, s]) => s.context.placement);
    const expected = ["pre-roll", "mid-roll", "post-roll"].filter((p) =>
      fault === "close"
        ? p === "pre-roll"
        : fault === "seek" || fault === "disconnect"
          ? p !== "mid-roll"
          : fault === "timeout"
            ? p !== "pre-roll"
            : !["no-frames", "autoplay", "blocked", "bad-xml"].includes(fault),
    );
    assert.deepEqual(charges, expected, fault);
    console.log(fault, charges);
    await page.close();
  }
  for (const mode of [
    "withdrawn",
    "missing",
    "failed",
    "seek",
    "rewind",
    "close",
  ]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(14000);
    const charges = [];
    let fallback = 0;
    const cleanOnly = mode === "missing" || mode === "withdrawn";
    const withdrawal = [];
    if (mode === "withdrawn") {
      await page.route("**/stream/verify", (route) =>
        route.fulfill({ status: 403 }),
      );
      page.on("response", (response) => {
        if (response.url().endsWith("/stream/verify"))
          withdrawal.push(response.status());
      });
      page.on("request", (r) => {
        if (
          r.url().includes("/api/v1/decisions") ||
          r.url().endsWith("/film.webm")
        )
          withdrawal.push("unexpected request");
      });
    }
    page.on("request", (r) => {
      if (r.url().endsWith("/confirm"))
        charges.push(r.postDataJSON().context.placement);
      if (r.url().endsWith("/film.m3u8")) fallback++;
    });
    if (mode === "missing")
      await page.route("**/stream/hls", (r) => r.abort("connectionreset"));
    await page.goto(origin + "/#hls");
    await page.evaluate(() =>
      document.querySelector("video").addEventListener("playing", (e) => {
        e.target.playbackRate = 5;
      }),
    );
    await page.getByRole("button", { name: "Odtwórz" }).click();
    const video = page.locator("video");
    if (mode === "failed") {
      const cta = page.getByRole("link", { name: "Otwórz reklamę" });
      await cta.waitFor();
      await video.evaluate((v) => v.pause());
      await cta.waitFor({ state: "hidden", timeout: 1000 });
      await video.evaluate((v) => v.play());
      await cta.waitFor();
    }
    if (mode === "withdrawn") {
      await page.waitForFunction(() => {
        const v = document.querySelector("video");
        return (
          v.currentTime > 1 &&
          Math.abs(v.duration - 12) < 0.2 &&
          v.videoWidth > 0
        );
      });
      assert.equal(
        await page.getByRole("link", { name: "Otwórz reklamę" }).isVisible(),
        false,
      );
    }
    if (!cleanOnly) {
      await page.waitForFunction(
        () => document.querySelector("video")?.currentTime >= 12,
      );
      if (mode === "failed") {
        const before = await video.evaluate((v) => {
          v.pause();
          const t = v.currentTime;
          v.dispatchEvent(new Event("error"));
          return t;
        });
        await page.waitForFunction(() => {
          const v = document.querySelector("video");
          return v.duration < 13 && v.currentTime > 1;
        });
        const after = await video.evaluate((v) => v.currentTime);
        assert.ok(
          Math.abs(before - 10 - after) < 1,
          "SSAI program clock drift",
        );
        console.log("fallback", before, after);
      }
      if (mode === "seek")
        await video.evaluate((v) => {
          v.currentTime = 27;
        });
      if (mode === "rewind")
        await video.evaluate((v) => {
          v.currentTime = 2;
        });
    }
    if (mode !== "close")
      await page.getByText("Koniec", { exact: true }).waitFor();
    if (mode === "withdrawn") assert.deepEqual(withdrawal, [403]);
    assert.equal(fallback, cleanOnly || mode === "failed" ? 1 : 0);
    assert.deepEqual(
      charges,
      cleanOnly
        ? []
        : mode === "seek"
          ? ["pre-roll", "post-roll"]
          : mode === "rewind"
            ? ["pre-roll", "mid-roll", "post-roll"]
            : ["pre-roll"],
    );
    console.log("ssai", mode, charges);
    await page.close();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
