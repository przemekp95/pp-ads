// Real FFmpeg, signed Stream sessions, Chromium and hls.js. Ads and clock shift are test doubles.
import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { build } from "vite";
import { chromium } from "playwright";
import { createHttp } from "../apps/api/main.ts";

test("SSAI restores a signed programme after reload without another decision or paid frame", async (t) => {
  process.env.PP_PROFILE = "local";
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  const stream = await createHttp("stream");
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
            return 'import {createElement} from "react";import {createRoot} from "react-dom/client";import {HlsPlayer} from "./apps/admin/stream/HlsPlayer.tsx";createRoot(document.body).render(createElement(HlsPlayer,{lab:false}));';
        },
      },
    ],
  });
  const browser = await chromium.launch();
  try {
    await stream.listen(0, "127.0.0.1");
    const origin = await stream.getUrl();
    const receipts = [];
    let decisions = 0;
    t.mock.method(globalThis, "fetch", async (url, init) => {
      const path = new URL(url).pathname;
      if (path.endsWith("/media"))
        return new Response(source, {
          headers: { "content-type": "video/webm" },
        });
      if (path.endsWith("/decisions")) {
        decisions++;
        return Response.json({
          fill: true,
          campaign: randomUUID(),
          spot: randomUUID(),
          version: 1,
        });
      }
      const { context, event } = JSON.parse(init.body);
      receipts.push({
        session: context.session,
        slot: context.placement,
        type: event?.type,
      });
      return Response.json({ state: "spent", completed: true });
    });
    for (const mode of [
      "rewind",
      "resume",
      "expired",
      "invalid",
      "withdrawn",
    ]) {
      const page = await browser.newPage();
      await page.route(origin + "/", (r) =>
        r.fulfill({
          contentType: "text/html",
          body: '<body><script type="module" src="/fixture.js"></script></body>',
        }),
      );
      await page.route(origin + "/fixture.js", (r) =>
        r.fulfill({
          contentType: "application/javascript",
          body: bundle.output[0].code,
        }),
      );
      const calls = [];
      page.on("response", (response) => {
        const path = new URL(response.url()).pathname;
        if (path.startsWith("/api/v1/stream/"))
          calls.push([path.split("/").pop(), response.status()]);
      });
      const button = page.getByRole("button", { name: "Odtwórz" });
      await page.addInitScript(() => {
        window.rendered = [];
        document.addEventListener(
          "playing",
          (e) => {
            e.target.playbackRate = 4;
          },
          true,
        );
      });
      const prior = decisions;
      receipts.length = 0;
      await page.goto(origin);
      await button.click();
      if (mode === "resume") {
        await page.waitForFunction(
          () => document.querySelector("video")?.currentTime > 1,
        );
        await page.reload();
        await button.click();
        await page.waitForFunction(
          () =>
            window.rendered.length > 0 ||
            document.querySelector("video")?.currentTime >= 10,
        );
        assert.ok(
          await page
            .locator("video")
            .evaluate((v) => v.currentTime >= 10 && v.currentTime < 15),
        );
      }
      await page.waitForFunction(
        () => document.querySelector("video")?.currentTime > 17,
      );
      await page.locator("video").evaluate((v) => v.pause());
      assert.equal(decisions - prior, 3);
      assert.deepEqual(
        receipts.filter((x) => x.type === "first-frame").map((x) => x.slot),
        ["pre-roll", "mid-roll"],
      );
      if (mode === "rewind") {
        const video = page.locator("video");
        await video.evaluate((v) => {
          window.framesAfterSeek = [];
          function sample(_, m) {
            window.framesAfterSeek.push([v.duration, m.mediaTime]);
            v.requestVideoFrameCallback(sample);
          }
          v.requestVideoFrameCallback(sample);
          v.currentTime = 2;
          void v.play().catch(() => {});
        });
        await page
          .getByText("Koniec", { exact: true })
          .waitFor({ timeout: 18000 });
        const rendered = await page.evaluate(() => window.framesAfterSeek);
        assert.ok(
          rendered.some(([duration, time]) => duration < 13 && time < 5),
          "earlier programme must remain reachable",
        );
        assert.ok(
          !rendered.some(([duration, time]) => duration > 40 && time < 26),
          "rewind showed a paid break",
        );
        assert.deepEqual(
          receipts.filter((x) => x.type === "first-frame").map((x) => x.slot),
          ["pre-roll", "mid-roll", "post-roll"],
        );
        assert.equal(decisions - prior, 3);
        console.log(
          "rewind clean programme and pending post-roll",
          rendered.length,
        );
        await page.close();
        continue;
      }
      await page.reload();
      await page.locator("video").evaluate((v) => {
        function frame(_, m) {
          window.rendered.push(m.mediaTime);
          v.requestVideoFrameCallback(frame);
        }
        v.requestVideoFrameCallback(frame);
      });
      const storage = await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage]),
      );
      assert.doesNotMatch(
        storage,
        /signature|m3u8|playlist|occurrence|issuer/i,
      );
      if (mode === "withdrawn") process.env.PP_SSAI_IMMEDIATE_WITHDRAWAL = "1";
      if (mode === "invalid") await page.context().clearCookies();
      if (mode === "expired")
        await page.evaluate(() => {
          const now = Date.now.bind(Date);
          Date.now = () => now() + 200000;
        });
      await button.click();
      if (mode === "resume") {
        // The post-roll arrived only after the second restore. Its guard must be live too.
        await page.waitForFunction(
          () => document.querySelector("video")?.currentTime > 33,
        );
        await page.locator("video").evaluate((v) => {
          window.activeFrames = window.rendered;
          window.rendered = [];
          v.currentTime = 27;
        });
      }
      await page
        .getByText("Koniec", { exact: true })
        .waitFor({ timeout: 15000 });
      assert.equal(
        decisions - prior,
        3,
        "restore cannot reserve a second timeline",
      );
      assert.equal(calls.filter(([op]) => op === "hls").length, 1);
      assert.deepEqual(
        calls.filter(([op]) => op === "restore"),
        [
          ...(mode === "resume" ? [["restore", 201]] : []),
          [
            "restore",
            mode === "invalid" ? 404 : mode === "withdrawn" ? 403 : 201,
          ],
        ],
      );
      assert.equal(calls.filter(([op]) => op === "film.m3u8").length, 1);
      const frames = await page.evaluate(
        () => window.activeFrames ?? window.rendered,
      );
      if (mode === "resume") {
        const back = await page.evaluate(() => window.rendered);
        assert.ok(
          back.length > 4 && back.every((t) => t >= 6.9 && t < 12),
          "post-roll replayed after seek",
        );
      }
      assert.ok(frames.length > 4);
      const offset = mode === "resume" ? 26 : 6;
      assert.ok(
        frames.every((t) => t >= offset - 0.01) && frames[0] < offset + 1,
        `Unexpected resumed time ${Math.min(...frames)}`,
      );
      assert.deepEqual(
        receipts.filter((x) => x.type === "first-frame").map((x) => x.slot),
        mode === "resume"
          ? ["pre-roll", "mid-roll", "post-roll"]
          : ["pre-roll", "mid-roll"],
      );
      assert.equal(new Set(receipts.map((x) => x.session)).size, 1);
      console.log(
        mode,
        "first frame",
        frames[0],
        "decisions",
        decisions - prior,
      );
      if (mode === "withdrawn") delete process.env.PP_SSAI_IMMEDIATE_WITHDRAWAL;
      if (mode === "resume") {
        assert.deepEqual(
          await page.evaluate(async () => {
            const issue = await fetch("/api/v1/stream/hls", {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-pp-resume": "1",
              },
              body: "{}",
            });
            const { session } = await issue.json();
            const nonce = issue.headers.get("x-pp-resume");
            const restore = async () =>
              (
                await fetch("/api/v1/stream/restore", {
                  method: "POST",
                  headers: { "content-type": "application/json" },
                  body: JSON.stringify({ session, nonce }),
                })
              ).status;
            return [
              ...(await Promise.all([restore(), restore()])).sort(),
              await restore(),
            ];
          }),
          [201, 404, 404],
        );
      }
      await page.close();
    }
  } finally {
    await browser.close();
    await stream.close();
  }
});
