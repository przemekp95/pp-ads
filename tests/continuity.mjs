import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import db from "oracledb";

const stream = "http://127.0.0.1:4322";
const children = new Set();
async function start(role) {
  const files =
    role === "ads" ? ["db", "roles", "issuer"] : ["stream", "issuer", "media"];
  const child = spawn(
    process.execPath,
    [
      ...files.map((x) => "--env-file=.local/" + x + ".env"),
      "dist/apps/api/main.js",
    ],
    {
      env: { PATH: process.env.PATH, PP_PROFILE: "local", PP_SERVICE: role },
      stdio: ["ignore", "ignore", "inherit"],
    },
  );
  children.add(child);
  child.once("exit", () => children.delete(child));
  for (let i = 0; i < 100; i++) {
    await delay(100);
    assert.ok(children.has(child), role + " failed to start");
    const base = role === "ads" ? "http://127.0.0.1:4321" : stream;
    const response = await fetch(base + "/api/health", {
      signal: AbortSignal.timeout(600),
    }).catch(() => null);
    if (response?.ok) return child;
  }
  throw Error(role + " health timeout");
}
async function stop(child) {
  if (!children.has(child)) return;
  const done = once(child, "exit");
  child.kill("SIGTERM");
  await done;
}
const browser = await chromium.launch();
const dbConn = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: "127.0.0.1:15317/FREEPDB1",
});
async function spent() {
  return (
    await dbConn.execute(
      "select count(*),nvl(sum(micros),0) from ad_hold where state='spent'",
    )
  ).rows[0];
}
async function playback(mode) {
  const page = await browser.newPage();
  try {
    const posts = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
    });
    if (mode === "timeout") await page.route("**/api/v1/decisions", () => {});
    if (mode === "invalid" || mode === "empty")
      await page.route("**/api/v1/decisions", (route) =>
        route.fulfill({ json: { fill: mode === "invalid" } }),
      );
    await page.goto(stream + "/#avod");
    const decision = page.waitForResponse(
      (r) => r.url() === stream + "/api/v1/decisions",
      { timeout: 5000 },
    );
    if (mode === "timeout") decision.catch(() => {});
    await page.getByRole("button", { name: "Rozpocznij seans" }).click();
    if (mode !== "timeout")
      assert.equal((await decision).status(), mode === "offline" ? 503 : 200);
    await page.waitForFunction(
      () => {
        const v = document.querySelector("video");
        return (
          v?.currentSrc.endsWith("/film.webm") &&
          v.currentTime > 0.4 &&
          v.getVideoPlaybackQuality().totalVideoFrames > 3
        );
      },
      undefined,
      { timeout: 5500 },
    );
    assert.deepEqual(posts, ["/api/v1/stream/break", "/api/v1/decisions"]);
    console.log(mode, "film playing");
  } finally {
    await page.close();
  }
}
try {
  const before = await spent();
  await start("stream");
  for (const name of ["film.webm", "cover.jpg"]) {
    const asset = await fetch(stream + "/media/" + name, {
      headers: { range: "bytes=0-9" },
    });
    assert.equal(asset.status, 206);
    assert.equal((await asset.arrayBuffer()).byteLength, 10);
  }
  await stop(await start("ads"));
  for (const mode of ["offline", "invalid", "empty", "timeout"])
    await playback(mode);
  assert.deepEqual(await spent(), before);
  await start("ads");
  const post = async (path, body) =>
    fetch(stream + "/api/v1/" + path, {
      method: "POST",
      headers: { origin: stream, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    });
  const signed = await (await post("stream/break", { vp9: true })).json();
  const result = await post("decisions", signed);
  assert.equal(result.status, 201);
  const choice = await result.json();
  assert.equal(typeof choice.fill, "boolean");
  const replay = await post("decisions", signed);
  assert.deepEqual(await replay.json(), choice);
  assert.deepEqual(
    (
      await dbConn.execute(
        "select count(*) from ad_choice where occurrence=:id",
        { id: signed.context.occurrence },
      )
    ).rows,
    [[1]],
  );
  assert.deepEqual(await spent(), before);
  console.log("recovered, one choice, no debit");
} finally {
  await Promise.all([...children].map(stop));
  await browser.close();
  await dbConn.close();
}
