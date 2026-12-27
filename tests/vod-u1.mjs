// SHAKA_PACKAGER=... node --import tsx tests/vod-u1.mjs <synthetic VP9 WebM>
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile, mkdtemp } from "node:fs/promises";
import { mock } from "node:test";
import { chromium } from "playwright";
import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { createHttp } from "../apps/api/main.ts";
import { catalog } from "../apps/api/media/vod.ts";

const source = process.argv[2];
assert.ok(source && process.env.SHAKA_PACKAGER);
const digest = createHash("sha256")
  .update(await readFile(source))
  .digest("hex");
console.log("source SHA-256", digest);
await readFile(".local/media/cover.jpg");
const recording = await mkdtemp(".local/vod-u1-");
for (const role of ["ADMIN", "EDITOR", "TECH", "LEGAL", "OPERATOR"])
  process.env["MEDIA_" + role + "_TOKEN"] = randomBytes(32).toString("hex");
process.env.PP_PROFILE = "local";
const app = await createHttp("stream");
const browser = await chromium.launch();
let close;
try {
  close = await isolatedOracle();
  // Fresh tables only. Do not execute legacy SYS upgrade PL/SQL as PP_DEMO.
  const c = await db.getConnection();
  try {
    for (const name of [
      "media-library",
      "ingest",
      "editorial",
      "publication",
      "history",
    ]) {
      const sql = await readFile("scripts/" + name + ".sql", "utf8");
      for (const [statement] of sql.matchAll(
        /^(?:create table if not exists|merge into)[^;]+/gim,
      ))
        await c.execute(statement.replaceAll("PP_STREAM.", ""));
    }
    await c.commit();
  } finally {
    await c.close();
  }
  mock.method(db, "createPool", async () => db.getPool());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  const context = await browser.newContext({ recordVideo: { dir: recording } });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  const role = (name) =>
    page
      .getByLabel("Token lokalny")
      .fill(process.env["MEDIA_" + name + "_TOKEN"]);
  const button = (name) => page.getByRole("button", { name, exact: true });
  async function action(name, endpoint, status = 201) {
    const result = page.waitForResponse(
      (r) => r.url().endsWith("/" + endpoint),
      { timeout: endpoint === "abr" ? 180000 : 10000 },
    );
    await button(name).click();
    const r = await result;
    console.log(endpoint, r.status());
    assert.equal(r.status(), status);
    if (endpoint === "abr") return r.json();
  }
  await page.goto(origin + "/#media");
  await role("ADMIN");
  await action("Nadaj dostęp", "role");
  await role("OPERATOR");
  await page.getByLabel("Plik WebM").setInputFiles(source);
  await action("Prześlij film", "ingest");
  await page.getByText("Przyjęto film.").waitFor();
  await role("ADMIN");
  const report = await action("Uruchom FFmpeg", "abr");
  assert.equal(report.encrypted, true);
  assert.equal(report.digest, digest);
  console.log(report.jobId, report.heights);
  await role("EDITOR");
  await page.getByLabel("Identyfikator filmu").fill("demo");
  await page.getByLabel("Nazwa filmu").fill("Orbita");
  await page.getByLabel("Identyfikator serii").fill("galaktyka");
  await page.getByLabel("Prawa do").fill("2099-01-01");
  await action("Zapisz szkic VOD", "draft");
  for (const actor of ["EDITOR", "TECH", "LEGAL"]) {
    await role(actor);
    await action("Zatwierdź wersję", "review");
  }
  await role("ADMIN");
  await action("Opublikuj VOD", "publish");
  await checkCatalog(origin);
  const viewer = await context.newPage();
  const files = new Set();
  viewer.on("response", (response) => {
    if (response.url().includes("/api/v1/vod/") && response.ok())
      files.add(response.url().split("/").at(-1));
  });
  await viewer.goto(origin + "/#vod");
  await viewer.getByLabel("Film lub seria").fill("galaktyka");
  await viewer.getByRole("button", { name: /Orbita/ }).click();
  await viewer.locator("video").evaluate((v) => {
    v.muted = true;
    v.play().catch(() => {});
  });
  await viewer.waitForFunction(
    () => document.querySelector("video")?.currentTime > 0.3,
    null,
    { timeout: 10000 },
  );
  console.log(
    "playback",
    await viewer.locator("video").evaluate((v) => ({
      frames: v.getVideoPlaybackQuality().totalVideoFrames,
      width: v.videoWidth,
    })),
    [...files],
  );
  assert.ok(files.has("license"));
  await viewer.getByRole("button", { name: "English" }).click();
  await viewer.waitForFunction(
    () =>
      performance
        .getEntriesByType("resource")
        .some((e) => e.name.includes("/seg-5-")),
    null,
    { timeout: 5000 },
  );
  await viewer.getByRole("button", { name: /Audiodeskrypcja/ }).click();
  await viewer.waitForFunction(
    () =>
      performance
        .getEntriesByType("resource")
        .some((e) => e.name.includes("/seg-6-")),
    null,
    { timeout: 5000 },
  );
  console.log(
    "audio switched",
    [...files].filter((f) => /^seg-[56]-/.test(f)),
  );
  const segment = await viewer.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .find((name) => name.endsWith(".m4s")),
  );
  assert.ok(segment);
  async function checkSegment(status) {
    const result = await viewer.evaluate(async (url) => {
      const start = performance.now();
      const r = await fetch(url);
      return {
        status: r.status,
        bytes: (await r.arrayBuffer()).byteLength,
        ms: Math.round(performance.now() - start),
      };
    }, segment);
    console.log("segment", result);
    assert.equal(result.status, status);
  }
  await checkSegment(200);
  const post = async (path, status) => {
    const response = await context.request.post(path, {
      headers: { origin },
      data: { title: "demo" },
    });
    assert.equal(response.status(), status);
    assert.equal(response.headers()["cache-control"], "private, no-store");
    console.log("session", new URL(path).pathname.split("/").pop(), status);
    return response.json();
  };
  const startUrl = origin + "/api/v1/vod/start";
  const renewUrl = new URL("renew", segment).href;
  await post(renewUrl, 201);
  const tab = await context.newPage();
  await tab.goto(origin + "/#vod");
  const started = tab.waitForResponse((r) => r.url() === startUrl);
  await tab.getByRole("button", { name: /Orbita/ }).click();
  assert.equal((await started).status(), 201);
  await post(startUrl, 403);
  await tab.reload();
  const next = tab.waitForResponse((r) => r.url() === startUrl);
  await tab.getByRole("button", { name: /Orbita/ }).click();
  const refreshed = await next;
  assert.equal(refreshed.status(), 201);
  const second = await refreshed.json();
  await post(startUrl, 403);
  await post(origin + "/api/v1/vod/" + second.id + "/close", 201);
  await checkSegment(200);
  await action("Wycofaj VOD", "withdraw");
  await checkSegment(403);
  await post(renewUrl, 403);
  const denied = await viewer.evaluate(
    async () =>
      (
        await fetch("/api/v1/vod/start", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: '{"title":"demo"}',
        })
      ).status,
  );
  assert.equal(denied, 403);
  await action("Odbierz dostęp", "role");
  await context.close();
  console.log("U1 development recording", recording, browser.version());
} finally {
  await browser.close();
  await app.close();
  await close?.();
}

async function checkCatalog(origin) {
  const pool = db.getPool();
  const started = performance.now();
  const c = await db.getConnection();
  console.log(
    "pool",
    Math.round(performance.now() - started),
    "ms",
    pool.connectionsOpen,
    "open",
    pool.connectionsInUse,
    "in use",
  );
  try {
    const spy = mock.method(c, "execute");
    async function page(expected, after = "") {
      spy.mock.resetCalls();
      const started = performance.now();
      const data = await catalog(
        c,
        { q: "galaktyka", after },
        new Date().toISOString().slice(0, 10),
      );
      assert.equal(spy.mock.callCount(), 1);
      assert.equal(data.items.length, expected);
      console.log(
        "catalog",
        expected,
        "rows",
        spy.mock.callCount(),
        "SQL",
        Math.round(performance.now() - started),
        "ms",
        Buffer.byteLength(JSON.stringify(data)),
        "bytes",
      );
      return data;
    }
    for (const encoding of ["identity", "gzip"]) {
      const start = performance.now();
      const response = await fetch(origin + "/api/v1/vod/catalog", {
        method: "POST",
        headers: {
          origin,
          "accept-encoding": encoding,
          "content-type": "application/json",
        },
        body: '{"q":"galaktyka"}',
      });
      assert.equal(response.status, 201);
      console.log(
        "HTTP",
        encoding,
        response.headers.get("content-encoding"),
        (await response.arrayBuffer()).byteLength,
        "bytes",
        Math.round(performance.now() - start),
        "ms",
      );
    }
    await page(1);
    // Same filters and gate. Use tiny placeholder BLOBs for the catalog projection.
    for (let i = 1; i <= 21; i++) {
      const title = "episode" + String(i).padStart(2, "0");
      for (const sql of [
        "insert into media_revision(publisher_id,title_id,revision_no,actor_id,payload) select 'pp',:title,1,actor_id,replace(payload,'pp/demo/','pp/'||:title||'/') from media_revision where title_id='demo'",
        "insert into media_gate select 'pp',:title,1,source_id,device,play_mode,avod,1,1,1 from media_gate where title_id='demo'",
        "insert into media_copy select 'pp',:title,1,digest,empty_blob(),empty_blob() from media_copy where title_id='demo'",
        "insert into media_release select 'pp',:title,1,access_key from media_release where title_id='demo'",
      ])
        await c.execute(sql, { title });
    }
    const first = await page(20);
    assert.equal(first.next, "episode19");
    const [sql, binds] = spy.mock.calls[0].arguments;
    await c.execute("explain plan for " + sql, binds);
    const plan = (
      await c.execute(
        "select plan_table_output from table(dbms_xplan.display(null,null,'BASIC'))",
      )
    ).rows;
    console.log(
      "catalog plan",
      plan.flat().filter((line) => /INDEX|TABLE ACCESS/.test(line)),
    );
    const rest = await page(2, first.next);
    assert.deepEqual(
      rest.items.map((m) => m.title),
      ["episode20", "episode21"],
    );
    spy.mock.restore();
  } finally {
    await c.rollback();
    await c.close();
  }
}
