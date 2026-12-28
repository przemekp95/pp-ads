import { chromium } from "playwright";
import db from "oracledb";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";
const ads = "http://127.0.0.1:4321";
const stream = "http://127.0.0.1:4322";
const button = (page, name) =>
  page.getByRole("button", { name, exact: true }).click();
export function verifyDaily(id, day, csv, proof, key) {
  const header =
    "campaign,day,mode,fills,holds,charges,frames,starts,q1,q2,q3,clicks,completions,errors,reviews,expected,debit,unresolved,discrepancies,daily,balance";
  assert.equal(
    csv,
    [
      header,
      id +
        "," +
        day +
        ",csai,1,1,1,1,1,1,1,1,0,1,0,0,20000,20000,0,0,20000,99980000",
      "",
    ].join("\r\n"),
  );
  assert.deepEqual(proof, {
    sha256: createHash("sha256").update(csv).digest("hex"),
    signature: createHmac("sha256", key).update(csv).digest("hex"),
  });
}

async function panel(browser, token, name) {
  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  await page.goto(ads + "/#campaigns");
  await page
    .getByLabel("Token lokalny")
    .fill(token)
    .catch(() => {
      throw Error("Local panel login failed");
    });
  await button(page, "Połącz");
  await page.getByText("Nowa kampania", { exact: true }).waitFor();
  if (name)
    await page.locator(".house-entry").filter({ hasText: name }).click();
  return page;
}

async function save(page, label, path) {
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url() === ads + "/api/v1/campaigns" + path,
    ),
    button(page, label),
  ]);
  assert.equal(response.status(), 201, label);
  // Chromium can evict the response body of a media upload. Read committed
  // state independently, without replaying the POST.
  const saved = path
    ? await fetch(response.url().slice(0, response.url().lastIndexOf("/")), {
        headers: { authorization: "Bearer " + process.env.REVIEWER_TOKEN },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      })
    : response;
  if (path) assert.equal(saved.status, 200);
  const item = await saved.json();
  await page.getByText("Wersja " + item.version, { exact: true }).waitFor();
  return item;
}

async function create(browser) {
  const name = "Orbita " + randomUUID().slice(0, 8);
  const author = await panel(browser, process.env.AUTHOR_TOKEN);
  await button(author, "Nowa kampania");
  await author.getByLabel("Nazwa kampanii").fill(name);
  await author.getByLabel("Priorytet").fill("100");
  await author.getByLabel("Tempo emisji").selectOption("fast");
  const draft = await save(author, "Utwórz szkic", "");
  assert.deepEqual(
    [draft.placement, draft.budget, draft.cpm],
    ["pre-roll", 100000000, 2000],
  );
  const path = "/" + draft.id + "/";
  await author.getByLabel("Plik WebM").setInputFiles(".local/media/spot.webm");
  const uploaded = await save(author, "Prześlij spot", path + "spot");
  await author.close();
  const reviewer = await panel(browser, process.env.REVIEWER_TOKEN, name);
  const approved = await save(reviewer, "Zatwierdź", path + "approve");
  assert.equal(approved.status, "approved");
  await reviewer.close();
  const owner = await panel(browser, process.env.AUTHOR_TOKEN, name);
  const item = await save(owner, "Uruchom", path + "start");
  assert.deepEqual(
    [item.status, item.spot, item.version],
    ["running", uploaded.spot, 4],
  );
  return { item, owner };
}

async function play(browser, item) {
  const page = await browser.newPage();
  try {
    await page.goto(stream + "/#csai");
    const [decision, confirmation, completion] = await Promise.all([
      ...["decisions", "decisions/confirm", "decisions/complete"].map((path) =>
        page.waitForResponse(
          (r) =>
            r.request().method() === "POST" &&
            r.url() === stream + "/api/v1/" + path,
          { timeout: 30000 },
        ),
      ),
      button(page, "Rozpocznij seans"),
    ]);
    for (const response of [decision, confirmation, completion])
      assert.equal(response.status(), 201);
    const { context, event } = confirmation.request().postDataJSON();
    assert.deepEqual(
      [context.placement, context.evidence, event.type],
      ["pre-roll", "csai", "first-frame"],
    );
    assert.ok(event.frames > 0);
    assert.equal(
      decision.request().postDataJSON().context.occurrence,
      context.occurrence,
    );
    assert.deepEqual(await decision.json(), {
      campaign: item.id,
      spot: item.spot,
      version: item.version,
      fill: true,
    });
    const first = await confirmation.json();
    assert.deepEqual(
      [
        first.campaign,
        first.state,
        first.verdict,
        first.count,
        first.spentMicros,
        first.duplicate,
      ],
      [item.id, "spent", "accepted", 1, 20000, false],
    );
    assert.equal(
      completion.request().postDataJSON().context.occurrence,
      context.occurrence,
    );
    assert.equal((await completion.json()).completed, true);
    return { occurrence: context.occurrence, eventId: event.id };
  } finally {
    await page.close();
  }
}

async function reports(browser, item, day, dir) {
  const page = await panel(browser, process.env.REVIEWER_TOKEN, item.name);
  const region = page.getByRole("region", { name: "Raport rozliczeń" });
  let report;
  for (let i = 0; i < 30; i++) {
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === ads + "/api/v1/campaigns/" + item.id + "/audit",
      ),
      button(page, "Raport rozliczeń"),
    ]);
    assert.equal(response.status(), 200);
    report = await response.json();
    if (report.freshness === "fresh" && report.count === 1) break;
    await wait(250);
  }
  await region.getByText(report.generatedAt, { exact: true }).waitFor();
  assert.equal(report.reconciled, true);
  assert.deepEqual(
    await region.locator("dd").allTextContents(),
    [
      item.id,
      report.generatedAt,
      "Aktualny",
      "Uzgodniono",
      1,
      1,
      1,
      1,
      1,
      20000,
      20000,
      0,
    ].map(String),
  );
  await page.getByLabel("Dzień rozliczenia").fill(day);
  await button(page, "Przygotuj CSV");
  await page.getByText("Dzień uzgodniony", { exact: false }).first().waitFor();
  async function file(label, extension) {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("link", { name: label, exact: true }).click(),
    ]);
    const path = dir + "/campaign." + extension;
    await download.saveAs(path);
    return readFileSync(path, "utf8");
  }
  const csv = await file("Pobierz CSV", "csv");
  const proof = JSON.parse(await file("Suma i podpis", "json"));
  verifyDaily(item.id, day, csv, proof, process.env.REPORT_SIGNING_KEY);
  return proof.sha256;
}

async function snapshot(c, id) {
  return (
    await c.execute(
      `select h.campaign_id,h.occurrence,h.state,s.result_state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.campaign_id<>:id order by h.occurrence`,
      [id],
    )
  ).rows;
}

async function run(dir) {
  assert.match(dir, /^\.local\/[a-zA-Z0-9._-]+$/);
  assert.ok(!dir.endsWith("/..") && !dir.endsWith("/."));
  assert.equal(process.env.PP_PROFILE, "local");
  assert.equal(process.env.PP_PROOF, "1");
  assert.equal(process.env.PP_DB_CONNECT, "127.0.0.1:1521/FREEPDB1");
  for (const key of ["AUTHOR_TOKEN", "REVIEWER_TOKEN", "REPORT_SIGNING_KEY"])
    assert.ok(/^[a-f0-9]{64}$/.test(process.env[key] ?? ""), key + " missing");
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString: process.env.PP_DB_CONNECT,
  });
  try {
    const browser = await chromium.launch();
    try {
      const { item, owner } = await create(browser);
      const before = await snapshot(c, item.id);
      const { occurrence, eventId } = await play(browser, item);
      await button(owner, "Zakończ");
      const ended = await save(
        owner,
        "Potwierdź zakończenie",
        "/" + item.id + "/end",
      );
      assert.equal(ended.status, "ended");
      await owner.close();
      const { rows } = await c.execute(
        `select h.day_key,h.occurrence,h.version,h.state,s.result_state,s.debit_micros,e.event_id,e.verdict,e.playback_mode
from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence
left join ad_playback_event e on e.occurrence=h.occurrence and e.event_type='first-frame'
where h.campaign_id=:id`,
        [item.id],
      );
      assert.equal(rows.length, 1);
      const day = rows[0][0];
      assert.deepEqual(rows[0].slice(1), [
        occurrence,
        item.version,
        "spent",
        "spent",
        20000,
        eventId,
        "accepted",
        "csai",
      ]);
      const sha256 = await reports(browser, item, day, dir);
      assert.deepEqual(await snapshot(c, item.id), before);
      writeFileSync(
        dir + "/campaign-proof.json",
        JSON.stringify({
          browser: browser.version(),
          campaign: item.id,
          spot: item.spot,
          occurrence,
          eventId,
          day,
          sha256,
          priorHolds: before.length,
          debitMicros: 20000,
          status: ended.status,
        }),
        { mode: 0o600 },
      );
      console.log(
        "Campaign panel → CSAI → Oracle → signed CSV: 1 charge, 20000 micro-PLN, existing holds unchanged",
      );
    } finally {
      await browser.close();
    }
  } finally {
    await c.close();
  }
}
if (import.meta.main) await run(process.argv[2]);
