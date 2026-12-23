import { chromium } from "playwright";
import assert from "node:assert/strict";

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const reports = [];
  page.on("response", (response) => {
    if (response.url().endsWith("/api/v1/decisions/confirm")) {
      reports.push({ signed: response.request().postDataJSON(), response });
    }
  });
  await page.goto("http://127.0.0.1:4322/#rolls");
  await page.evaluate(() =>
    document.addEventListener(
      "playing",
      (e) => {
        e.target.playbackRate = 8;
      },
      true,
    ),
  );
  await page.getByLabel("Symuluj utratę odpowiedzi").check();
  await page.getByRole("button", { name: "Rozpocznij seans" }).click();
  await page
    .getByText("Koniec filmu", { exact: true })
    .waitFor({ timeout: 30000 });
  await page
    .getByText("post-roll · Duplikat · bez dopłaty", { exact: true })
    .waitFor({ timeout: 5000 });
  assert.equal(reports.length, 6);
  for (const [index, placement] of [
    "pre-roll",
    "mid-roll",
    "post-roll",
  ].entries()) {
    const { signed, response } = reports[index * 2],
      retry = reports[index * 2 + 1];
    assert.equal(signed.context.placement, placement);
    assert.deepEqual(retry.signed, signed);
    const first = await response.json(),
      last = await retry.response.json();
    assert.equal(first.state, "spent");
    assert.equal(first.duplicate, false);
    assert.equal(last.duplicate, true);
    assert.equal(last.spentMicros, first.spentMicros);
    assert.equal(last.count, first.count);
    assert.equal(last.reconciled, true);
    console.log(placement, last.count, last.spentMicros);
  }
} finally {
  await browser.close();
}
