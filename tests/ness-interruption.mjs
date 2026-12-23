import { chromium } from "playwright";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
let child;
async function start() {
  child = spawn(process.execPath, ["dist/apps/api/main.js"], {
    env: { ...process.env, PP_SERVICE: "ads" },
    stdio: ["ignore", "ignore", "inherit"],
  });
  for (let i = 0; i < 60; i++) {
    await delay(100);
    assert.equal(child.exitCode, null);
    if (
      (
        await fetch("http://127.0.0.1:4321/api/health", {
          signal: AbortSignal.timeout(500),
        }).catch(() => null)
      )?.ok
    )
      return;
  }
  throw Error("No Ads health");
}
async function stop() {
  if (child && child.exitCode === null && !child.signalCode) {
    const done = once(child, "exit");
    child.kill();
    await done;
  }
}
const browser = await chromium.launch();
try {
  await start();
  const p = await browser.newPage();
  const acks = [];
  await p.route("**/api/v1/decisions/confirm", async (route) => {
    const real = await route.fetch();
    const entry = await real.json();
    acks.push([
      route.request().postDataJSON().context.placement,
      entry.state,
      entry.duplicate,
    ]);
    if (acks.length === 1) return route.abort("connectionreset");
    return route.fulfill({ response: real });
  });
  await p.goto("http://127.0.0.1:4322/#rolls");
  await p.evaluate(() =>
    document.addEventListener(
      "playing",
      (e) => {
        e.target.playbackRate = 6;
      },
      true,
    ),
  );
  await p.getByRole("button", { name: "Rozpocznij seans" }).click();
  await p
    .getByText("pre-roll · Duplikat · bez dopłaty", { exact: true })
    .waitFor({ timeout: 8000 });
  await p.waitForFunction(
    () => document.querySelector("video").currentTime > 2,
  );
  await stop();
  await p
    .getByText("mid-roll · Reklama niedostępna", { exact: true })
    .waitFor({ timeout: 13000 });
  await p.waitForFunction(
    () => document.querySelector("video").currentTime > 48,
  );
  await start();
  await p
    .getByText("Koniec filmu", { exact: true })
    .waitFor({ timeout: 17000 });
  assert.deepEqual(acks, [
    ["pre-roll", "spent", false],
    ["pre-roll", "spent", true],
    ["post-roll", "spent", false],
  ]);
  console.log(
    "Transport ACK dropped after commit. Ads stopped during film, mid skipped, post restored.",
  );
} finally {
  await stop();
  await browser.close();
}
