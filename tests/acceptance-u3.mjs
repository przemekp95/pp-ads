import { chromium } from "playwright";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sign } from "../dist/packages/contracts/sign.js";
import db from "oracledb";
import { localOracle } from "../dist/packages/contracts/local-oracle.js";
const origin = "http://127.0.0.1:4318";
assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
const browser = await chromium.launch();
try {
  let page = await browser.newPage();
  const author = page;
  const reviewer = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(`${origin}/#campaigns`);
  const click = (name) =>
    page.getByRole("button", { name, exact: true }).click();
  const name = `Spot ${Date.now()}`;
  async function login(token) {
    assert.ok(token);
    const input = page.getByLabel("Token lokalny");
    await input.waitFor();
    await input.fill(token).catch(() => {
      throw new Error("Błąd wprowadzania tokenu");
    });
    await click("Połącz");
    await page.getByText("Nowa kampania", { exact: true }).waitFor();
  }
  const version = (n) =>
    page.getByText(`Wersja ${n}`, { exact: true }).waitFor();
  await login(process.env.AUTHOR_TOKEN);
  await click("Nowa kampania");
  await page.getByLabel("Nazwa kampanii").fill(name);
  await page.getByLabel("Tempo emisji").selectOption("fast");
  await page.getByLabel("Limit kontaktów").fill("1");
  await page.getByLabel("Budżet (zł)").fill("0.04");
  await page.getByLabel("Limit dzienny (zł)").fill("0.04");
  await click("Utwórz szkic");
  await version(1);
  await page.getByLabel("Priorytet").fill("3");
  await click("Zapisz zmiany");
  await version(2);
  await page.getByLabel("Plik WebM").setInputFiles(".local/media/spot.webm");
  await click("Prześlij spot");
  await version(3);
  await page.waitForFunction(
    () => document.querySelector("video")?.readyState >= 2,
  );
  await click("Zatwierdź");
  await page.getByRole("alert").filter({ hasText: "Brak uprawnień" }).waitFor();
  async function reopen(token) {
    await click("Rozłącz");
    page = token === process.env.AUTHOR_TOKEN ? author : reviewer;
    await page.goto(`${origin}/#campaigns`);
    await login(token);
    await page.getByRole("button", { name: new RegExp(name) }).click();
  }
  await reopen(process.env.REVIEWER_TOKEN);
  await page.getByLabel("Priorytet").fill("99");
  await page.getByRole("button", { name: new RegExp(name) }).click();
  await page.waitForFunction(
    () => !document.querySelector("fieldset").disabled,
  );
  assert.equal(await page.getByLabel("Priorytet").inputValue(), "3");
  await click("Zatwierdź");
  await version(4);
  await reopen(process.env.AUTHOR_TOKEN);
  const starting = page.waitForResponse((r) => r.url().endsWith("/start"));
  await click("Uruchom");
  await version(5);
  const campaign = await (await starting).json();
  const viewer = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: ".local/u3", size: { width: 1280, height: 800 } },
  });
  const player = await viewer.newPage();
  await player.goto(`${origin}/#rolls`);
  const decision = player.waitForResponse((r) =>
    r.url().endsWith("/decisions"),
  );
  await player.getByRole("button", { name: "Rozpocznij seans" }).click();
  const response = await decision;
  const { context } = response.request().postDataJSON();
  const selected = await response.json();
  assert.equal(selected.fill, true);
  assert.equal(selected.campaign, campaign.id);
  assert.equal(selected.spot, campaign.spot);
  assert.equal(selected.version, 5);
  await player.waitForFunction(() => {
    const v = document.querySelector('video[aria-label="Reklama"]');
    return v?.currentSrc.startsWith("blob:") && v.currentTime > 0.1;
  });
  await player.waitForFunction(
    () => {
      const v = document.querySelector("video");
      return v?.currentSrc.endsWith("/media/film.webm") && v.currentTime > 1;
    },
    undefined,
    { timeout: 16000 },
  );
  await viewer.close();
  console.log("Viewer:", await player.video().path());
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString: localOracle(process.env.PP_DB_CONNECT),
  });
  try {
    const tenant = await c.execute(
      "select tenant_id from house_campaign where id=:id",
      { id: campaign.id },
    );
    assert.deepEqual(tenant.rows, [["pp-solutions"]]);
    console.log("pp-solutions", campaign.id, campaign.spot);
    async function check(
      patch,
      reason,
      version = 5,
      settle = "release",
      encoding = "identity",
    ) {
      const issued = await page.request.post(`${origin}/api/v1/stream/break`, {
        data: { vp9: true },
        headers: { origin },
      });
      assert.equal(issued.status(), 201);
      const fresh = (await issued.json()).context;
      const data = sign({ ...fresh, ...patch }, process.env.ISSUER_KEY);
      const started = performance.now();
      const r = await page.request.post(`${origin}/api/v1/decisions`, {
        data,
        headers: { origin, "accept-encoding": encoding },
      });
      assert.equal(r.status(), 201);
      const result = await r.json();
      assert.equal(result.fill, reason === "selected");
      if (result.fill) {
        assert.deepEqual(result, {
          fill: true,
          campaign: campaign.id,
          spot: campaign.spot,
          version,
        });
        const held = await c.execute(
          "select campaign_id,version,micros from ad_hold where occurrence=:id",
          { id: data.context.occurrence },
        );
        assert.deepEqual(held.rows, [[campaign.id, version, 20000]]);
        const done = await page.request.post(
          `${origin}/api/v1/decisions/${settle}`,
          { data, headers: { origin } },
        );
        assert.equal(done.status(), 201);
        const state = await c.execute(
          "select state from ad_hold where occurrence=:id",
          { id: data.context.occurrence },
        );
        assert.deepEqual(state.rows, [
          [settle === "release" ? "released" : "spent"],
        ]);
      } else {
        const holds = await c.execute(
          "select 1 from ad_hold where occurrence=:id",
          { id: data.context.occurrence },
        );
        assert.deepEqual(holds.rows, []);
      }
      const [saved] = (
        await c.execute("select reason from ad_choice where occurrence=:id", {
          id: data.context.occurrence,
        })
      ).rows;
      assert.equal(saved[0], reason);
      console.log(
        reason,
        encoding,
        r.headers()["content-encoding"] ?? "identity",
        r.headers()["content-length"],
        Math.round(performance.now() - started),
        "ms",
      );
      const { occurrence, expires, ...conditions } = data.context;
      return conditions;
    }
    const free = randomUUID();
    const baseline = await check({ session: free }, "selected");
    async function reject(factor, patch, reason, encoding) {
      const actual = await check(
        { session: free, ...patch },
        reason,
        undefined,
        undefined,
        encoding,
      );
      assert.deepEqual(actual, { ...baseline, ...patch });
      console.log("pair", factor, reason);
    }
    await reject("category", { category: "news" }, "no_eligible_campaign");
    await reject(
      "placement",
      { placement: "mid-roll" },
      "no_eligible_campaign",
    );
    await reject("cap", { session: context.session }, "cap");
    const startField = page.getByLabel("Początek");
    const initial = await startField.inputValue();
    async function schedule(value, v) {
      await click("Wstrzymaj");
      await version(v);
      await check({ session: free }, "no_eligible_campaign");
      await startField.fill(value);
      await click("Zapisz zmiany");
      await version(v + 1);
      await reopen(process.env.REVIEWER_TOKEN);
      await click("Zatwierdź");
      await version(v + 2);
      await reopen(process.env.AUTHOR_TOKEN);
      await click("Uruchom");
      await version(v + 3);
    }
    await schedule(
      new Date(Date.now() + 3600000).toISOString().slice(0, 16),
      6,
    );
    await reject("start", {}, "window");
    await schedule(initial, 10);
    assert.deepEqual(await check({ session: free }, "selected", 13), baseline);
    await check({ session: randomUUID() }, "selected", 13, "confirm");
    await reject("budget", {}, "budget");
    await reject("budget", {}, "budget", "gzip");
    const spent = await c.execute(
      "select count(*),sum(micros) from ad_hold where campaign_id=:id and state='spent'",
      { id: campaign.id },
    );
    assert.deepEqual(spent.rows, [[2, 40000]]);
    console.log("spent", spent.rows);
    await click("Zakończ");
    await click("Potwierdź zakończenie");
    await version(14);
    const rows = (
      await c.execute(
        "select version,actor_id,status from house_revision where campaign_id=:id order by version",
        { id: campaign.id },
      )
    ).rows;
    assert.equal(rows.length, 14);
    const revisions = await c.execute(
      "select start_ms,spot_id,name,publisher,placement,category,content,end_ms,priority,cpm,budget,daily,pace,cap,url from house_revision where campaign_id=:id and version in (5,9,13) order by version",
      { id: campaign.id },
    );
    const [first, future, restored] = revisions.rows;
    assert.equal(first[1], campaign.spot);
    assert.equal(first.at(-1), "https://pp.example/spot");
    assert.deepEqual(
      rows.map((r) => r[2]),
      "draft draft draft approved running paused draft approved running paused draft approved running ended".split(
        " ",
      ),
    );
    assert.deepEqual(restored, first);
    assert.deepEqual(future.slice(1), first.slice(1));
    assert.ok(future[0] > Date.now());
    for (const [v, actor] of rows)
      assert.equal(actor, [4, 8, 12].includes(v) ? "reviewer" : "author");
    console.log("U3 history", JSON.stringify(rows));
  } finally {
    await c.close();
  }
} finally {
  await browser.close();
}
