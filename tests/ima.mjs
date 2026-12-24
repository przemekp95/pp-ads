import { chromium } from "playwright";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { auditPreRoll } from "./ima-ledger.mjs";
const before =
  process.env.IMA_LEDGER === "1" ? await auditPreRoll() : undefined;
const pause = () => delay(process.env.IMA_RECORD ? 2200 : 0);
const browser = await chromium.launch();
try {
  const size = { width: 1280, height: 720 };
  const page = await browser.newPage({
    viewport: size,
    recordVideo: process.env.IMA_RECORD
      ? { dir: ".local/ima-record", size }
      : undefined,
  });
  page.setDefaultTimeout(18000);
  let calls = 0,
    confirm = 0,
    release = 0,
    gam = 0;
  page.on("request", (r) => {
    const u = new URL(r.url());
    if (u.hostname === "imasdk.googleapis.com") calls++;
    if (
      ["pubads.g.doubleclick.net", "pagead2.googlesyndication.com"].includes(
        u.hostname,
      ) &&
      u.pathname === "/gampad/ads"
    )
      gam++;
    if (u.pathname.endsWith("/confirm")) confirm++;
    if (u.pathname.endsWith("/release")) release++;
  });
  const url = process.env.LAB_URL ?? "http://127.0.0.1:4322";
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  await page.goto(`${url}/#lab`);
  await page.getByRole("button", { name: "English" }).click();
  const tab = page.getByRole("link", { name: "Google IMA" });
  assert.equal(await tab.count(), 1, "Lab must offer opt-in IMA");
  await tab.click();
  assert.equal(calls, 0);
  const start = page.getByRole("button", { name: "PP Ads VAST" });
  await start.waitFor();
  assert.ok(
    await start.evaluate(
      (button) =>
        getComputedStyle(button).color !==
        getComputedStyle(button).backgroundColor,
    ),
    "CTA contrast",
  );
  const gamButton = page.getByRole("button", { name: /GAM/ });
  await gamButton.hover();
  assert.ok(
    await gamButton.evaluate(
      (b) => getComputedStyle(b).backgroundColor !== "rgb(237, 241, 252)",
    ),
    "GAM hover cannot be white on light grey",
  );
  const film = () =>
    page.waitForFunction(
      () => document.querySelector(".ima video")?.currentTime > 0.1,
    );
  await page.route("https://imasdk.googleapis.com/**", (r) => r.abort());
  await pause();
  await start.click();
  await film();
  assert.equal(confirm, 0);
  await page.unroute("https://imasdk.googleapis.com/**");
  console.log("Blocked SDK → film, zero confirmations");
  if (process.env.IMA_ONLINE === "1") {
    const lost = process.env.IMA_DROP === "1";
    if (lost)
      await page.route(
        url + "/api/v1/decisions/confirm",
        async (route) => {
          const response = await route.fetch({ maxRedirects: 0 });
          assert.ok(response.ok());
          const result = await response.json();
          assert.equal(result.duplicate, false);
          assert.equal(result.state, "spent");
          await route.abort("failed");
        },
        { times: 1 },
      );
    await pause();
    await start.click();
    await page.getByText("pre-roll · IMA complete").waitFor();
    await film();
    await page
      .getByText(
        lost
          ? "pre-roll · Duplicate · no extra charge"
          : "pre-roll · Charge posted",
      )
      .waitFor();
    assert.equal(confirm, lost ? 2 : 1);
    console.log("PP VAST → complete, film", { lost, confirm });
    for (const text of ["start", "impression", "25%", "50%", "75%"])
      await page.getByText("pre-roll · IMA " + text, { exact: true }).waitFor();
    await pause();
    await page.getByRole("button", { name: /GAM/ }).click();
    await film();
    await page.getByText("pre-roll · IMA error 303").waitFor();
    assert.ok(gam > 0);
    assert.equal(confirm, lost ? 2 : 1);
    console.log("GAM test request → film, no new charge", {
      calls,
      confirm,
      release,
      gam,
    });
  }
  await pause();
  await page.close();
  if (before !== undefined)
    assert.equal(
      await auditPreRoll(),
      before + (process.env.IMA_ONLINE === "1" ? 1 : 0),
    );
  if (page.video()) console.log(await page.video().path());
} finally {
  await browser.close();
}
