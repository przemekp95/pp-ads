import { chromium } from "playwright";
import db from "oracledb";
import assert from "node:assert/strict";
import { setTimeout as wait } from "node:timers/promises";
assert.equal(process.env.PP_PROOF, "1");
assert.equal(process.env.PP_PROFILE, "local");
const connectString = process.env.PP_DB_CONNECT;
assert.equal(connectString, "127.0.0.1:1521/FREEPDB1");
const origin = "http://127.0.0.1:4321",
  token = process.env.REVIEWER_TOKEN;
assert.ok(/^[a-f0-9]{64}$/.test(token));
async function get(path) {
  const r = await fetch(`${origin}/api/v1/campaigns${path}`, {
    headers: { authorization: `Bearer ${token}` },
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(r.status, 200);
  return r.json();
}
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  assert.equal((await page.goto(`${origin}/#campaigns`)).status(), 200);
  await page
    .getByLabel("Token lokalny")
    .fill(token)
    .catch(() => {
      throw Error("Reviewer login failed");
    });
  const click = (name) => page.getByRole("button", { name }).click();
  await click("Połącz");
  const campaigns = await get("?limit=20&offset=0");
  const c = await db.getConnection({
    user: "PP_DEMO",
    password: process.env.DB_PASS,
    connectString,
  });
  try {
    let total = 0;
    const first = Number(process.argv[2]) === 6;
    for (const [name, count, released] of [
      ["Demo pre-roll", first ? 2 : 4, 0],
      [
        "Demo mid-roll",
        first
          ? 2
          : process.argv[2] === "14"
            ? 6
            : process.argv[2] === "13"
              ? 5
              : 3,
        0,
      ],
      ["Demo post-roll", first ? 2 : 4, 0],
      ["Ledger proof", 1, 1],
    ]) {
      const matches = campaigns.filter((x) => x.name === name);
      assert.equal(matches.length, 1);
      const id = matches[0].id;
      const rows = (
        await c.execute(
          "select h.occurrence,h.state,h.micros,s.result_state,s.debit_micros from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence where h.campaign_id=:id",
          { id },
        )
      ).rows;
      const holds = count + released;
      assert.equal(rows.length, holds);
      assert.equal(new Set(rows.map((r) => r[0])).size, holds);
      assert.deepEqual(rows.map((row) => row.slice(1)).sort(), [
        ...Array(released).fill(["released", 20000, "released", 0]),
        ...Array(count).fill(["spent", 20000, "spent", 20000]),
      ]);
      if (!released) total += count;
      let report;
      for (let i = 0; i < 30; i++) {
        report = await get(`/${id}/audit`);
        if (report.freshness === "fresh") break;
        await wait(200);
      }
      const { generatedAt, ...actual } = report;
      assert.ok(Date.parse(generatedAt));
      assert.deepEqual(actual, {
        campaign: id,
        freshness: "fresh",
        holds,
        finalized: holds,
        settlements: holds,
        matched: holds,
        count,
        spentMicros: count * 20000,
        expectedMicros: count * 20000,
        mismatches: 0,
        reconciled: true,
      });
      await click(new RegExp(name));
      await page.waitForFunction(
        (value) =>
          document.querySelector('input[name="name"]')?.value === value,
        name,
      );
      await click("Raport rozliczeń");
      const panel = page.getByRole("region", { name: "Raport rozliczeń" });
      await panel.getByText(generatedAt, { exact: true }).waitFor();
      assert.deepEqual(
        await panel.locator("dd").allTextContents(),
        [
          id,
          generatedAt,
          "Aktualny",
          "Uzgodniono",
          holds,
          holds,
          holds,
          holds,
          count,
          count * 20000,
          count * 20000,
          0,
        ].map(String),
      );
      console.log("Panel = REST = Oracle", name, count, count * 20000);
    }
    assert.equal(total, Number(process.argv[2]));
  } finally {
    await c.close();
  }
} finally {
  await browser.close();
}
