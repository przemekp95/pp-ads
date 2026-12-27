import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { scheduleRoute } from "./schedule.mjs";
const dir = mkdtempSync(".local/schedule-");
let running = false;
const server = createServer(async (req, res) => {
  res.setHeader("content-security-policy", "default-src 'self'");
  if (!(await scheduleRoute(req, res, dir, () => running)))
    res.writeHead(404).end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const base = "http://127.0.0.1:" + server.address().port + "/schedule";
  await page.goto(base);
  const submit = async (selector) => {
    const response = page.waitForResponse(
      (r) => r.request().method() === "POST",
    );
    await page.fill("#reason", "Próba lokalna");
    await page.click(selector);
    assert.equal((await response).status(), 200);
  };
  const other = await browser.newPage();
  await other.goto(base);
  const race = async (tab) => {
    await tab.fill("#reason", "Próba równoległa");
    const response = tab.waitForResponse(
      (r) => r.request().method() === "POST",
    );
    await tab.click("#publish");
    return (await response).status();
  };
  const results = await Promise.all([race(page), race(other)]);
  assert.deepEqual(results.sort(), [200, 409]);
  await page.reload();
  await submit("tbody button");
  await page
    .getByText("40 s", { exact: true })
    .first()
    .waitFor({ timeout: 5000 });
  running = true;
  assert.equal(await race(page), 409);
  const output = {};
  for (const path of ["plan", "epg", "audit"]) {
    const data = await (await fetch(base + "/" + path)).json();
    writeFileSync(dir + "/" + path + ".json", JSON.stringify(data));
    output[path] = data;
  }
  assert.equal(output.audit.length, 2);
  assert.equal(output.plan.revision, output.epg.revision);
  assert.equal(output.epg.slots[2].startMs - output.plan.startMs, 70000);
  console.log(
    dir,
    browser.version(),
    output.plan.revision,
    output.plan.slots.length,
    output.epg.slots.length,
  );
} finally {
  await browser.close();
  server.close();
}
