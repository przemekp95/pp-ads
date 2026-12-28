// Isolated Chromium EME regression, with a synthetic VOD release and history store.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createHash } from "node:crypto";
import { chromium } from "playwright";
import { build } from "vite";
import { VodEdge } from "../apps/api/media/vod-edge.ts";

const tracks = process.argv.includes("--tracks")
  ? await import("./vod-tracks.mjs")
  : null;
const rotation = process.argv.includes("--rotation")
  ? await import("./vod-rotation.mjs")
  : null;
const binary = resolve(process.env.SHAKA_PACKAGER ?? "");
assert.equal(
  createHash("sha256")
    .update(await readFile(binary))
    .digest("hex"),
  "7a3cf35ad146fd7810b4ededab363c8a3e6121d1b2c8391f53863126186f9ee6",
);
process.env.SHAKA_PACKAGER = binary;
const cwd = process.cwd();
const dir = await mkdtemp(join(tmpdir(), "pp-vod-"));
async function fixture() {
  process.chdir(dir);
  try {
    const { encryptAbr, readEncrypted, readKey } =
      await import("../apps/api/media/abr-key.ts");
    if (rotation)
      return await rotation.makeRotation(dir, {
        encryptAbr,
        readEncrypted,
        readKey,
      });
    if (tracks) await tracks.encodeSource(dir);
    else
      execFileSync("ffmpeg", [
        "-nostdin",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=s=320x180:r=24:d=32",
        "-c:v",
        "libx264",
        "-preset",
        "ultrafast",
        "-threads",
        "1",
        "-g",
        "48",
        "-seg_duration",
        "2",
        "-f",
        "dash",
        "manifest.mpd",
      ]);
    const digest = createHash("sha256")
      .update(await readFile("manifest.mpd"))
      .digest("hex");
    await encryptAbr(digest, dir);
    const first = await readEncrypted(digest, "seg-0-1.m4s");
    assert.ok(
      first.includes(Buffer.from("senc")),
      "first segment lacks CENC samples",
    );
    if (tracks) await tracks.checkTiming((file) => readEncrypted(digest, file));
    return new VodEdge(
      async (title) =>
        title === "synthetic"
          ? {
              digest,
              rightsId: "pp/synthetic/eme",
              release: "local",
              device: "web",
              territory: "PL",
              mode: "vod",
              origin: "synthetic",
              avod: true,
              from: 0,
              until: Date.now() + 120000,
            }
          : undefined,
      readEncrypted,
      readKey,
    );
  } finally {
    process.chdir(cwd);
  }
}
const origin = "http://127.0.0.1:4322";
async function verify(browser, edge) {
  const result = await build({
    configFile: false,
    logLevel: "error",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      lib: {
        entry: "tests/vod-player.tsx",
        formats: ["iife"],
        name: "VodTest",
      },
    },
  });
  const script = result[0].output[0].code;
  let progress = { revision: 0, positionMs: null };
  const unexpected = [];
  async function open(outage, rotationScenario) {
    const page = await browser.newPage({ serviceWorkers: "block" });
    const stats = { licenses: 0, closed: 0 };
    let session;
    page.setDefaultTimeout(10000);
    await page.route("**/*", async (route) => {
      const req = route.request();
      const { pathname, origin: host } = new URL(req.url());
      if (host === origin) {
        if (pathname === "/")
          return route.fulfill({
            contentType: "text/html",
            body: "<body></body>",
          });
        if (["/vod-pl.vtt", "/vod-en.vtt"].includes(pathname))
          return route.fulfill({
            contentType: "text/vtt",
            path: `apps/admin/public${pathname}`,
          });
        if (pathname === "/api/v1/stream/history/synthetic") {
          if (req.method() === "POST") {
            const update = req.postDataJSON();
            if (update.revision !== progress.revision)
              return route.fulfill({ status: 409 });
            progress = {
              revision: progress.revision + 1,
              positionMs: update.positionMs,
            };
          }
          return route.fulfill({ json: progress });
        }
        if (pathname === "/api/v1/vod/catalog")
          return route.fulfill({
            json: { items: [{ title: "synthetic", name: "Orbita" }] },
          });
        if (pathname === "/api/v1/vod/start") {
          if (rotation)
            assert.ok(!session, "rotation must stay in one VOD session");
          session = await edge.start(req.postDataJSON().title);
          return route.fulfill({ json: { id: session.id } });
        }
        if (session && pathname.startsWith(`/api/v1/vod/${session.id}/`)) {
          const { id, token } = session;
          const file = pathname.split("/").at(-1);
          if (file === "close") {
            edge.close(id, token);
            stats.closed++;
            return route.fulfill({ json: { closed: true } });
          }
          if (file === "license") {
            stats.licenses++;
            if (rotation)
              return rotation.license(
                page,
                edge,
                id,
                token,
                req.postDataJSON().kids,
                route,
                rotationScenario,
              );
            if (outage) {
              await new Promise((resolve) => setTimeout(resolve, 500));
              return route.fulfill({ status: 503 });
            }
            return route.fulfill({
              json: await edge.license(id, token, req.postDataJSON().kids),
            });
          }
          if (/^(manifest\.mpd|init-\d+\.mp4|seg-\d+-\d+\.m4s)$/.test(file)) {
            const body = await edge.get(id, token, file);
            if (tracks) await tracks.pace(file, body.length);
            return route.fulfill({
              contentType:
                file === "manifest.mpd" ? "application/dash+xml" : "video/mp4",
              body,
            });
          }
        }
      }
      unexpected.push(pathname);
      return route.abort();
    });
    await page.goto(origin);
    await page.evaluate(() => {
      window.presented = 0;
      const observer = new MutationObserver(() => {
        const video = document.querySelector("video");
        if (!video) return;
        observer.disconnect();
        function count(_, metadata) {
          window.lastTime = metadata.mediaTime;
          window.presented++;
          video.requestVideoFrameCallback(count);
        }
        video.requestVideoFrameCallback(count);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    });
    await page.addScriptTag({ content: script });
    await page.getByRole("button", { name: "Orbita" }).click();
    return { page, stats };
  }
  if (rotation) {
    await rotation.verify(open);
    assert.deepEqual(unexpected, []);
    return;
  }
  if (tracks) {
    const { page, stats } = await open(false);
    await tracks.checkPlayback(page);
    assert.equal(stats.licenses, 1);
    assert.deepEqual(unexpected, []);
    return;
  }
  const failed = await open(true);
  await failed.page.getByRole("alert").waitFor();
  await failed.page.waitForLoadState("networkidle");
  assert.deepEqual(failed.stats, { licenses: 1, closed: 1 });
  assert.equal(await failed.page.locator("video").count(), 0);
  assert.equal(await failed.page.evaluate(() => window.presented), 0);
  assert.equal(progress.positionMs, null);
  await failed.page.close();
  const first = await open(false);
  await first.page.locator("video").evaluate(async (v) => {
    v.muted = true;
    await v.play();
  });
  await first.page.waitForFunction(
    () =>
      document.querySelector("video")?.currentTime > 0.3 &&
      window.presented > 0,
  );
  const saved = first.page.waitForResponse(
    (r) =>
      r.url().endsWith("/history/synthetic") &&
      r.request().method() === "POST" &&
      r.request().postDataJSON().positionMs >= 20000,
  );
  await first.page.locator("video").evaluate((v) => {
    v.currentTime = 21;
    v.pause();
  });
  assert.equal((await saved).status(), 200);
  assert.equal(first.stats.licenses, 1);
  const second = await open(false);
  // MSE may align a seek to a neighbouring segment. Measure the actual
  // presentation after resume rather than a transient currentTime assignment.
  const resumed = await second.page.locator("video").evaluate(
    async (v) => {
      v.muted = true;
      const frame = new Promise((resolve) =>
        v.requestVideoFrameCallback((_, metadata) =>
          resolve(metadata.mediaTime),
        ),
      );
      await v.play();
      return frame;
    },
    undefined,
    { timeout: 10000 },
  );
  assert.ok(Math.abs(resumed - 21) <= 2, `unexpected first frame ${resumed}`);
  assert.equal(second.stats.licenses, 1);
  assert.deepEqual(unexpected, []);
  console.log(
    browser.version(),
    "503 closed, zero frames, no fallback, two protected players, saved 21s, resumed",
    resumed,
  );
}
try {
  const edge = await fixture();
  const browser = await chromium.launch();
  try {
    await verify(browser, edge);
  } finally {
    await browser.close();
  }
} finally {
  await rm(dir, { recursive: true, force: true });
}
