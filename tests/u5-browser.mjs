import { chromium } from "playwright";
import { randomUUID, createHash, createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
const [dir, phase] = process.argv.slice(2);
assert.match(dir, /^\.local\/u5\.[a-zA-Z0-9]+$/);
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const ads = "http://127.0.0.1:4321",
  stream = "http://127.0.0.1:4322";
const browser = await chromium.launch();
const button = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
async function panel(token, name) {
  const page = await browser.newPage();
  page.setDefaultTimeout(7500);
  await page.goto(ads + "/#campaigns");
  await page
    .getByLabel("Token lokalny")
    .fill(token)
    .catch(() => {
      throw Error("login failed");
    });
  await button(page, "Połącz");
  await page.getByText("Nowa kampania", { exact: true }).waitFor();
  if (name) await page.getByRole("button", { name: new RegExp(name) }).click();
  return page;
}
async function action(page, label, verb) {
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/" + verb),
  );
  await button(page, label);
  const r = await response;
  assert.equal(r.status(), 201, label);
  const endpoint = r.url().slice(0, -verb.length - 1);
  const item = await (
    await fetch(endpoint, {
      headers: { authorization: "Bearer " + process.env.REVIEWER_TOKEN },
    })
  ).json();
  await page.getByText("Wersja " + item.version, { exact: true }).waitFor();
  return item;
}
async function setup(name, placement) {
  const page = await panel(process.env.AUTHOR_TOKEN);
  await button(page, "Nowa kampania");
  await page.getByLabel("Nazwa kampanii").fill(name);
  await page.getByLabel("Miejsce emisji").fill(placement);
  await page.getByLabel("Tempo emisji").selectOption("fast");
  await page.getByLabel("Limit kontaktów").fill("5");
  await page.getByLabel("Budżet (zł)").fill("1");
  await page.getByLabel("Limit dzienny (zł)").fill("1");
  await button(page, "Utwórz szkic");
  await page.getByText("Wersja 1", { exact: true }).waitFor();
  await page.getByLabel("Plik WebM").setInputFiles(".local/media/spot.webm");
  await action(page, "Prześlij spot", "spot");
  await page.close();
  const review = await panel(process.env.REVIEWER_TOKEN, name);
  await action(review, "Zatwierdź", "approve");
  await review.close();
  const owner = await panel(process.env.AUTHOR_TOKEN, name);
  const campaign = await action(owner, "Uruchom", "start");
  assert.equal(campaign.cpm, 2000);
  return { owner, id: campaign.id };
}
async function post(path, data) {
  const r = await fetch(stream + "/api/v1/" + path, {
    method: "POST",
    headers: { origin: stream, "content-type": "application/json" },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(6000),
  });
  assert.equal(r.status, 201, path);
  return r.json();
}
async function probe(placement, expected, n) {
  const ids = new Set();
  const session = randomUUID();
  for (let i = 0; i < n; i++) {
    const signed = await post("stream/break", {
      vp9: true,
      session,
      placement,
    });
    ids.add(signed.context.occurrence);
    const decision = await post("decisions", signed);
    assert.equal(decision.fill, Boolean(expected));
    if (expected) {
      assert.equal(decision.campaign, expected);
      assert.equal((await post("decisions/release", signed)).state, "released");
    }
  }
  assert.equal(ids.size, n);
  return [...ids];
}
async function api(id, resource) {
  const r = await fetch(ads + "/api/v1/campaigns/" + id + "/" + resource, {
    headers: { authorization: "Bearer " + process.env.REVIEWER_TOKEN },
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(r.status, 200, resource);
  return r.json();
}
async function playback(mode, placement) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir, size: { width: 960, height: 600 } },
  });
  const page = await ctx.newPage();
  const events = [],
    acks = [];
  let manifest;
  page.on("request", (r) => {
    if (r.method() !== "POST" || !r.url().includes("/api/v1/decisions/"))
      return;
    const { event, context } = r.postDataJSON();
    if (event)
      events.push({
        occurrence: context.occurrence,
        placement: context.placement,
        ...event,
      });
  });
  page.on("response", (r) => {
    if (r.url().endsWith("/stream/hls")) manifest = r;
  });
  await page.route("**/api/v1/decisions/confirm", async (route) => {
    const response = await route.fetch({ timeout: 5000 });
    const result = await response.json();
    acks.push([response.status(), result.state, result.duplicate]);
    if (acks.length === 1)
      return route.fulfill({ status: 503, body: "lost acknowledgement" });
    return route.fulfill({ response });
  });
  try {
    await page.goto(stream + (mode === "ssai" ? "/#hls" : "/#csai"));
    await page.evaluate(() =>
      document.addEventListener(
        "playing",
        (e) => {
          e.target.playbackRate = 2;
        },
        true,
      ),
    );
    const rendered = await page
      .locator("video")
      .first()
      .evaluateHandle((video) => {
        const intervals = new Set();
        function capture(_, meta) {
          intervals.add(Math.floor(meta.mediaTime / 2));
          video.requestVideoFrameCallback(capture);
        }
        video.requestVideoFrameCallback(capture);
        return intervals;
      });
    const cta = page.getByRole("link", { name: "Otwórz reklamę" });
    assert.equal(await cta.isVisible(), false);
    await button(page, mode === "ssai" ? "Odtwórz" : "Rozpocznij seans");
    if (placement) {
      await cta.waitFor({ timeout: 30000 });
      const open = ctx.waitForEvent("page");
      await cta.click();
      const tab = await open;
      await tab.waitForURL(stream + "/#stream");
      await tab.close();
    }
    await page
      .getByText(mode === "ssai" ? "Koniec" : "Koniec filmu", { exact: true })
      .waitFor({ timeout: 40000 });
    await delay(500);
    assert.equal(await cta.isVisible(), false);
    if (!placement) {
      const intervals = await rendered.evaluate((values) => [...values]);
      for (let i = 0; i < 6; i++)
        assert.ok(intervals.includes(i), "missing content interval " + i);
      console.log(mode, "presented two-second intervals", intervals.length);
      assert.equal(events.length, 0);
      assert.equal(acks.length, 0);
      return;
    }
    assert.deepEqual(acks, [
      [201, "spent", false],
      [201, "spent", true],
    ]);
    const frames = events.filter((e) => e.type === "first-frame");
    assert.equal(frames.length, 2);
    assert.deepEqual(frames[0], frames[1]);
    assert.equal(frames[0].placement, placement);
    const types = [
      "first-frame",
      "start",
      "q1",
      "q2",
      "q3",
      "click",
      "complete",
    ];
    for (const kind of types)
      assert.equal(
        new Set(events.filter((e) => e.type === kind).map((e) => e.id)).size,
        1,
        kind,
      );
    let validUntil;
    if (mode === "ssai") {
      const plan = await manifest.json();
      assert.equal(plan.breaks.length, 1);
      const context = plan.breaks[0].signed.context;
      assert.equal(context.occurrence, frames[0].occurrence);
      validUntil = context.expires;
      assert.ok(validUntil > frames[0].atMs);
    }
    return {
      events,
      acks,
      validUntil,
      occurrence: frames[0].occurrence,
      video: await page.video().path(),
    };
  } catch (error) {
    console.error(
      mode,
      placement,
      acks,
      events.map((e) => e.type),
      (await page.locator("main").innerText()).slice(-180),
    );
    throw error;
  } finally {
    await ctx.close();
  }
}
async function verify({ id, name, day, mode }, stage) {
  const report = await api(id, "daily/" + day);
  assert.equal(report.reconciled, true);
  assert.equal(report.debit, 20000);
  assert.equal(report.balance, 980000);
  assert.ok(
    report.csv.includes(
      "," + mode + ",1,1,1,1,1,1,1,1,1,1,0,0,20000,20000,0,0,",
    ),
    report.csv,
  );
  assert.equal(
    report.sha256,
    createHash("sha256").update(report.csv).digest("hex"),
  );
  assert.equal(
    report.signature,
    createHmac("sha256", process.env.REPORT_SIGNING_KEY)
      .update(report.csv)
      .digest("hex"),
  );
  const panelPage = await panel(process.env.REVIEWER_TOKEN, name);
  await panelPage.getByLabel("Dzień rozliczenia").fill(day);
  await button(panelPage, "Przygotuj CSV");
  for (const [label, filename] of [
    ["Pobierz CSV", "csv"],
    ["Suma i podpis", "json"],
  ]) {
    const pending = panelPage.waitForEvent("download");
    await panelPage.getByRole("link", { name: label }).click();
    const file = dir + "/" + name + "-" + stage + "." + filename;
    await (await pending).saveAs(file);
    const body = readFileSync(file, "utf8");
    if (filename === "csv") assert.equal(body, report.csv);
    else
      assert.deepEqual(JSON.parse(body), {
        sha256: report.sha256,
        signature: report.signature,
      });
  }
  await panelPage.close();
  return report.sha256;
}
try {
  if (phase === "before") {
    const rows = [];
    for (const mode of ["csai", "ssai"])
      for (const placement of ["pre-roll", "mid-roll", "post-roll"]) {
        const name = "U5-" + randomUUID();
        console.log("Start", mode, placement, name);
        const { owner, id } = await setup(name, placement);
        const day = new Intl.DateTimeFormat("sv-SE", {
          timeZone: "Europe/Warsaw",
        }).format(new Date());
        const start = await api(id, "daily/" + day);
        assert.equal(start.balance, 1000000);
        assert.equal(start.debit, 0);
        const proof = await playback(mode, placement);
        await action(owner, "Wstrzymaj", "pause");
        const empty = await probe(placement, null, 20);
        let paused;
        for (let i = 0; i < 30; i++) {
          paused = await api(id, "audit");
          if (paused.freshness === "fresh") break;
          await delay(200);
        }
        assert.equal(paused.holds, 1);
        await action(owner, "Wznów", "start");
        await probe(placement, id, 1);
        await action(owner, "Wstrzymaj", "pause");
        await owner.close();
        const row = {
          id,
          name,
          mode,
          placement,
          day,
          initial: start.balance,
          empty,
          ...proof,
        };
        row.digest = await verify(row, "before");
        rows.push(row);
        writeFileSync(dir + "/u5.json", JSON.stringify(rows));
        console.log(
          "Verified",
          id,
          mode,
          placement,
          proof.occurrence,
          row.digest,
        );
      }
  } else if (phase === "after") {
    const rows = JSON.parse(readFileSync(dir + "/u5.json"));
    assert.equal(rows.length, 6);
    for (const row of rows) {
      assert.equal(await verify(row, "after"), row.digest);
      const audit = await api(row.id, "audit");
      assert.equal(audit.reconciled, true);
      assert.equal(audit.spentMicros, 20000);
      assert.equal(audit.count, 1);
    }
    console.log("REST + panel verified after restart", rows.length);
  } else {
    assert.ok(["empty", "offline"].includes(phase));
    for (const mode of ["csai", "ssai"]) await playback(mode);
    console.log(phase, "both modes completed without events");
  }
} finally {
  await browser.close();
}
