import { chromium } from "playwright";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const urls = [];
  page.on("response", (r) => {
    if (r.ok() && r.url().includes(".ts")) urls.push(new URL(r.url()).pathname);
  });
  await page.goto("http://127.0.0.1:18921/");
  const join = page.waitForResponse((r) => r.url().endsWith("/join"));
  await page.getByRole("button").click();
  const { fill } = await (await join).json();
  assert.equal(fill, false);
  await page.waitForFunction(
    () => document.querySelector("video").currentTime > 1,
    null,
    { timeout: 10000 },
  );
  assert.ok(urls.length > 0 && urls.every((s) => s.startsWith("/film")));
  const receipt = page.waitForResponse(
    (r) => r.url().includes("/confirm?cue="),
    { timeout: 80000 },
  );
  await writeFile(process.argv[2], "playing", { flag: "wx" });
  const r = await (await receipt).json();
  assert.equal(r.state, "spent");
  assert.equal(r.duplicate, false);
  assert.equal(r.reconciled, true);
  assert.ok(urls.includes("/spot0.ts"));
  await page.waitForFunction(
    () => document.querySelector("video").dataset.asset.startsWith("film"),
    null,
    { timeout: 18000 },
  );
  assert.equal(await page.locator("video").evaluate((v) => v.error), null);
  console.log(
    "PP TV same player: offline programme, recovered ad, confirmed once, film resumed",
  );
} finally {
  await browser.close();
}
