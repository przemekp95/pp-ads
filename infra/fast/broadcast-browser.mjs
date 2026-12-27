import { chromium } from "playwright";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  symlinkSync,
  copyFileSync,
  readdirSync,
} from "node:fs";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { createServer } from "node:net";

const base = "http://127.0.0.1:18921";
const check = createServer();
check.listen(18921, "127.0.0.1");
await once(check, "listening");
await new Promise((r) => check.close(r));
const cwd = mkdtempSync(".local/broadcast-");
console.log(cwd);
for (const name of ["infra", "node_modules"])
  symlinkSync(resolve(name), cwd + "/" + name);
mkdirSync(cwd + "/.local/pp-tv", { recursive: true });
symlinkSync(resolve(".local/media"), cwd + "/.local/media");
for (const file of readdirSync(".local/pp-tv"))
  if (/^(film|spot)(\d+\.ts|\.m3u8)$/.test(file))
    copyFileSync(".local/pp-tv/" + file, cwd + "/.local/pp-tv/" + file);
const server = spawn(process.execPath, ["infra/fast/server.mjs"], {
  cwd,
  stdio: ["ignore", "ignore", "inherit"],
});
const exit = once(server, "exit");
let browser;
try {
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) throw Error("Server failed");
    if (
      await fetch(base).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    await delay(250);
  }
  assert.equal(
    (await fetch(base + "/playout/start", { method: "POST" })).status,
    403,
  );
  assert.equal(
    (
      await fetch(base + "/playout/start", {
        method: "POST",
        headers: { origin: base },
      })
    ).status,
    409,
  );
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(18000);
  page.on("pageerror", (e) => console.error(e.message));
  await page.goto(base);
  await page.getByText("Ramówka", { exact: true }).click();
  await page.locator("#publish").waitFor();
  await page.fill(
    "#start",
    new Date(Date.now() - 10000).toISOString().slice(0, 19),
  );
  await page.fill("#reason", "Próba operatora");
  const saved = page.waitForResponse((r) => r.request().method() === "POST");
  await page.click("#publish");
  assert.equal((await saved).status(), 200);
  await page.goto(base + "/broadcast");
  const started = page.waitForResponse(
    (r) => r.url() === base + "/playout/start",
  );
  await page.click("#start");
  assert.equal((await started).status(), 202);
  const denied = await page.request.post(base + "/playout/start", {
    headers: { origin: base },
  });
  assert.equal(denied.status(), 409);
  await page.waitForFunction(
    () => document.querySelectorAll(".tracks article").length === 4,
  );
  for (const track of ["r1a", "r2b"]) {
    const manifest =
      track === "r1a"
        ? null
        : page.waitForResponse(
            (r) =>
              r.url() === base + "/playout/" + track + "/index.m3u8" && r.ok(),
          );
    await page.selectOption("#track", track);
    if (manifest) await manifest;
    await page.waitForFunction(
      () =>
        document.querySelector("video").readyState >= 2 &&
        document.querySelector("video").currentTime > 0,
    );
    console.log(
      track,
      await page
        .locator("video")
        .evaluate((v) => [v.videoWidth, v.videoHeight]),
    );
  }
  await page.goto(base + "/control");
  await page.waitForFunction(() => document.querySelector("button") !== null);
  console.log("control ready");
} finally {
  await browser?.close();
  if (server.exitCode === null) server.kill();
  await exit;
}
