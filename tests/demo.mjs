import { chromium } from "playwright";
import assert from "node:assert/strict";
import db from "oracledb";
import { writeFileSync } from "node:fs";
const root = "http://127.0.0.1:4317";
const connection = await db.getConnection({
  user: "PP_DEMO",
  password: process.env.DB_PASS,
  connectString: "127.0.0.1:15317/FREEPDB1",
});
const b = await chromium.launch();
try {
  for (let attempt = 1; attempt <= 3; attempt++) {
    const p = await b.newPage({
      recordVideo: { dir: ".local/proof", size: { width: 1280, height: 850 } },
      viewport: { width: 1280, height: 850 },
    });
    p.setDefaultTimeout(4000);
    await p.goto(root);
    const click = (text) => p.getByText(text, { exact: true }).click();
    const reset = async () => {
      await click("Reset demo");
      await click("Wyczyść dane");
      await p.getByText("Przywrócono ustawienia").waitFor();
    };
    await reset();
    const play = async (v) => {
      await p.getByLabel("Sesja").selectOption(v);
      await click("Odtwórz");
    };
    const film = () =>
      p.waitForFunction(
        () => {
          const v = document.querySelector("video");
          return v?.currentSrc.endsWith("film.webm") && v.currentTime > 0.15;
        },
        undefined,
        { timeout: 16000 },
      );
    const check = async (count, duplicates) => {
      const expected = [count, count * 20000, duplicates];
      const actual = (
        await connection.execute(
          "select count(*),nvl(sum(cost),0),nvl(sum(retries),0) from impressions where charged is not null",
        )
      ).rows[0];
      assert.deepEqual(actual, expected);
      const r = await (await p.request.get(`${root}/api/report`)).json();
      assert.deepEqual([r.count, r.spent, r.retries], expected);
      assert.equal(r.reserved, 0);
      await p
        .locator(
          '[data-spent="' +
            expected[1] +
            '"][data-retries="' +
            duplicates +
            '"]',
        )
        .waitFor();
      console.log(attempt, JSON.stringify(r));
    };
    await p.route("**/api/decision", (r) => r.abort());
    await play("A");
    await film();
    await check(0, 0);
    await p.unroute("**/api/decision");
    let lost = false;
    await p.route("**/api/impression/*", async (r) => {
      if (lost) return r.continue();
      const response = await r.fetch();
      assert(response.ok());
      lost = true;
      await r.abort();
    });
    await play("A");
    await p.getByText(/Reklama · 10/).waitFor();
    await film();
    assert(lost);
    await check(1, 1);
    await play("A");
    await p.getByText(/Limit sesji/).waitFor();
    await film();
    await check(1, 1);
    await play("B");
    await p.getByText(/Reklama · 10/).waitFor();
    await film();
    await check(2, 1);
    await play("C");
    await p.getByText(/Brak budżetu/).waitFor();
    await film();
    await check(2, 1);
    await p.screenshot({ path: ".local/demo.png", fullPage: true });
    await p.close();
    writeFileSync(".local/last-video", await p.video().path());
  }
} finally {
  await connection.close();
  await b.close();
}
