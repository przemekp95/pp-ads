import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { build } from "vite";

export async function players(origin) {
  const dir = await mkdtemp(join(tmpdir(), "pp-history-"));
  const browser = await chromium.launch();
  try {
    const file = join(dir, "film.webm");
    execFileSync("ffmpeg", [
      "-loglevel",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=size=64x64:rate=5:duration=60",
      "-c:v",
      "libvpx-vp9",
      "-threads",
      "1",
      file,
    ]);
    const movie = await readFile(file);
    const result = await build({
      configFile: false,
      logLevel: "error",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        write: false,
        lib: {
          entry: "tests/history-player.tsx",
          formats: ["iife"],
          name: "Player",
        },
      },
    });
    const script = result[0].output[0].code;
    const endpoint = `${origin}/api/v1/stream/history/synthetic`;
    async function open() {
      const page = await browser.newPage();
      page.setDefaultTimeout(6000);
      await page.route(`${origin}/fixture`, (r) =>
        r.fulfill({ contentType: "text/html", body: "<body></body>" }),
      );
      await page.route(`${origin}/film.webm`, (r) =>
        r.fulfill({ contentType: "video/webm", body: movie }),
      );
      await page.goto(`${origin}/fixture`);
      const read = page.waitForResponse(endpoint);
      await page.addScriptTag({ content: script });
      assert.equal((await read).status(), 200);
      await page.waitForFunction(
        () => document.querySelector("video")?.readyState >= 2,
      );
      return page;
    }
    async function pauseAt(page, seconds, status) {
      const saved = page.waitForResponse(
        (r) => r.url() === endpoint && r.request().method() === "POST",
      );
      await page.locator("video").evaluate(async (v, at) => {
        await v.play();
        v.currentTime = at;
        v.pause();
      }, seconds);
      const response = await saved;
      assert.equal(response.status(), status);
      return response.request().postDataJSON();
    }
    const a = await open();
    const first = await pauseAt(a, 23, 201);
    const b = await open();
    await b.waitForFunction(
      () => Math.abs(document.querySelector("video").currentTime - 23) < 0.2,
    );
    const resumed = await b.locator("video").evaluate((v) => v.currentTime);
    assert.ok(Math.abs(first.positionMs / 1000 - resumed) < 0.2);
    const next = await pauseAt(b, 36, 201);
    assert.notEqual(first.device, next.device);
    const removed = b.waitForResponse(
      (r) => r.url() === endpoint && r.request().method() === "POST",
    );
    await b.getByRole("button").click();
    assert.equal((await removed).status(), 201);
    await pauseAt(a, 28, 409);
    assert.equal((await (await fetch(endpoint)).json()).positionMs, null);
    console.log(
      "Chromium",
      browser.version(),
      "A",
      first.positionMs,
      "B resumed",
      resumed,
      "s, B saved",
      next.positionMs,
      "deleted, stale A 409",
    );
  } finally {
    await browser.close();
    await rm(dir, { recursive: true, force: true });
  }
}
