// Real FFmpeg, signed Stream sessions, Chromium and hls.js. Ads and clock shift are test doubles.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { build } from "vite";
import { chromium } from "playwright";
import { SessionController } from "../apps/api/stream/session.ts";
import { getSegment } from "../apps/api/stream/hls.ts";

test("SSAI renders three breaks; expired pauses return to content without presenting another spot", async (t) => {
  process.env.PP_PROFILE = "local";
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  const controller = new SessionController();
  const source = await readFile(".local/media/spot.webm");
  const bundle = await build({
    logLevel: "error",
    build: {
      write: false,
      rolldownOptions: { input: "fixture", output: { codeSplitting: false } },
    },
    plugins: [
      {
        name: "ssai",
        resolveId(id) {
          if (id === "fixture") return id;
        },
        load(id) {
          if (id === "fixture")
            return 'import {createElement} from "react";import {createRoot} from "react-dom/client";import {HlsPlayer} from "./apps/admin/stream/HlsPlayer.tsx";createRoot(document.body).render(createElement(HlsPlayer,{lab:true}));';
        },
      },
    ],
  });
  const browser = await chromium.launch();
  try {
    for (const mode of ["unsigned", "normal", "pause"]) {
      const pause = mode === "pause";
      const unsigned = mode === "unsigned";
      let ledgerRequests = 0;
      const choice = t.mock.method(globalThis, "fetch", async (url) =>
        url.endsWith("/media")
          ? new Response(source, { headers: { "content-type": "video/webm" } })
          : Response.json({
              fill: true,
              campaign: randomUUID(),
              spot: randomUUID(),
              version: 1,
            }),
      );
      const session = await controller.assemble({});
      choice.mock.restore();
      assert.deepEqual(
        session.breaks.map((b) => b.start),
        [0, 16, 32],
      );
      const page = await browser.newPage();
      const confirmations = [];
      const clean = await controller.film();
      let fallback = 0;
      let checked = 0;
      page.on("pageerror", (err) => console.error(err.message));
      await page.route("**/*", (route) => {
        const req = route.request();
        const path = new URL(req.url()).pathname;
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
        if (path === "/api/v1/stream/hls")
          return route.fulfill({
            json: unsigned
              ? {
                  playlist: "#EXTM3U\n#EXT-X-ENDLIST\n",
                  breaks: [
                    {
                      start: 0,
                      end: 10,
                      position: "pre",
                      signed: { context: { expires: Date.now() + 60000 } },
                    },
                  ],
                }
              : session,
          });
        if (path === "/api/v1/stream/verify") {
          checked++;
          if (unsigned) {
            assert.throws(() => controller.verify(req.postDataJSON()));
            return route.fulfill({ status: 400 });
          }
          return route.fulfill({ json: controller.verify(req.postDataJSON()) });
        }
        if (path === "/api/v1/stream/film.m3u8") {
          fallback++;
          return route.fulfill({
            body: clean,
            contentType: "application/vnd.apple.mpegurl",
          });
        }
        if (path === "/media/film.webm")
          return route.fulfill({
            path: ".local/media/film.webm",
            contentType: "video/webm",
          });
        if (path.startsWith("/hls/") || path.startsWith("/cmaf/"))
          return route.fulfill({
            body: getSegment(path.split("/").at(-1)),
            contentType: path.endsWith(".m3u8")
              ? "application/vnd.apple.mpegurl"
              : path.endsWith(".vtt")
                ? "text/vtt"
                : "video/mp4",
          });
        if (path.startsWith("/api/v1/decisions/")) {
          ledgerRequests++;
          if (path.endsWith("/confirm")) {
            const body = req.postDataJSON();
            assert.equal(body.event.type, "first-frame");
            assert.equal(body.event.mode, "ssai");
            confirmations.push(body.context.placement);
          }
          return route.fulfill({ json: { completed: true, state: "spent" } });
        }
        return route.abort();
      });
      await page.goto("http://127.0.0.1:4322/");
      const video = page.locator("video");
      const frames = await video.evaluateHandle((v) => {
        const state = {
          heights: [],
          intervals: [],
          afterPause: 0,
          paused: false,
        };
        function sample(_, m) {
          if (v.currentSrc.startsWith("blob:")) {
            if (!state.heights.includes(m.height)) state.heights.push(m.height);
            if (state.paused && m.mediaTime >= 16) state.afterPause++;
            if (!state.intervals.includes(Math.floor(m.mediaTime / 2)))
              state.intervals.push(Math.floor(m.mediaTime / 2));
          }
          v.requestVideoFrameCallback(sample);
        }
        v.requestVideoFrameCallback(sample);
        v.addEventListener("playing", () => {
          v.playbackRate = 5;
        });
        return state;
      });
      await page.getByText("Odtwórz", { exact: true }).click();
      if (unsigned) {
        await page.waitForFunction(
          () => document.querySelector("video")?.currentTime > 0.2,
          null,
          { timeout: 5000 },
        );
        assert.equal(checked, 1);
        assert.equal(fallback, 1);
        assert.equal(ledgerRequests, 0);
        await page.close();
        continue;
      }
      if (pause) {
        await page.waitForFunction(
          () => document.querySelector("video")?.currentTime >= 12,
        );
        await video.evaluate((v, frames) => {
          v.pause();
          frames.paused = true;
          const now = Date.now.bind(Date);
          Date.now = () => now() + 160000;
          return v.play().catch(() => {});
        }, frames);
        await page.waitForFunction(() => {
          const v = document.querySelector("video");
          return (
            v.currentSrc.startsWith("blob:") &&
            v.duration < 13 &&
            v.currentTime > 3
          );
        });
      }
      await page
        .getByText("Koniec", { exact: true })
        .waitFor({ timeout: 22000 });
      const state = await frames.jsonValue();
      assert.equal(fallback, pause ? 1 : 0);
      console.log({
        pause,
        heights: state.heights,
        intervals: state.intervals.length,
        expiredAdFrames: state.afterPause,
        confirmations,
      });
      assert.equal(checked, 1);
      assert.deepEqual(
        confirmations,
        pause ? ["pre-roll"] : ["pre-roll", "mid-roll", "post-roll"],
      );
      if (!pause) assert.deepEqual(state.heights, [360, 540]);
      if (!pause)
        assert.deepEqual(
          state.intervals,
          Array.from({ length: 21 }, (_, i) => i),
        );
      assert.equal(state.afterPause, 0);
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
