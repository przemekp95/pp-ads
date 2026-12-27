import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { chromium } from "playwright";

const origin = "http://127.0.0.1:4322";
const decision = "/api/v1/decisions";

async function ledger(db, occurrence) {
  const totals = await db.execute(
    `select
        (select count(*) from ad_settlement where result_state='spent'),
        (select nvl(sum(debit_micros),0) from ad_settlement),
        (select count(*) from ad_hold where state='spent')
      from dual`,
  );
  if (!occurrence) {
    assert.deepEqual(totals.rows, [[0, 0, 0]]);
    return;
  }
  assert.deepEqual(totals.rows, [[1, 20000, 1]]);
  const rows = await db.execute(
    `select h.state,h.micros,s.result_state,s.debit_micros
     from ad_hold h join ad_settlement s on s.occurrence=h.occurrence
     where h.occurrence=:id`,
    { id: occurrence },
  );
  assert.deepEqual(rows.rows, [["spent", 20000, "spent", 20000]]);
}

async function play(page, mode, status) {
  page.setDefaultTimeout(6000);
  const posts = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posts.push(new URL(r.url()).pathname);
  });
  await page.goto(origin + "/#rolls");
  const [response] = await Promise.all([
    page.waitForResponse(origin + decision),
    page.getByRole("button", { name: "Rozpocznij seans" }).click(),
  ]);
  assert.equal(response.status(), status);
  if (mode === "empty")
    assert.deepEqual(await response.json(), { fill: false });
  if (mode === "invalid")
    assert.deepEqual(await response.json(), { fill: true });
  if (mode === "malformed") assert.equal(await response.text(), "{");
  if (mode === "recovered") {
    assert.equal((await response.json()).fill, true);
    await page.waitForFunction(() => {
      const ad = document.querySelector('video[aria-label="Reklama"]');
      return ad.currentSrc.startsWith("blob:") && ad.currentTime > 0.1;
    });
  }
  const frames = await page.locator('video[aria-label="Orbita"]').evaluate(
    (video) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("film stalled")), 16000);
        let first;
        function frame(_, { presentedFrames, mediaTime }) {
          if (!video.currentSrc.endsWith("/media/film.webm"))
            return reject(Error("wrong source"));
          first ??= { presentedFrames, mediaTime };
          if (
            presentedFrames > first.presentedFrames + 3 &&
            mediaTime > first.mediaTime + 0.4
          ) {
            clearTimeout(timer);
            resolve([
              first.presentedFrames,
              presentedFrames,
              first.mediaTime,
              mediaTime,
            ]);
          } else video.requestVideoFrameCallback(frame);
        }
        video.requestVideoFrameCallback(frame);
      }),
  );
  console.log(mode, status, "film frames and media times", frames);
  if (mode !== "recovered")
    assert.deepEqual(posts, ["/api/v1/stream/break", decision]);
  return response;
}

async function failures(browser, db) {
  let mode;
  const calls = [];
  // Bind the vacant Ads port only after the actual Ads process has exited.
  const server = createServer((req, res) => {
    calls.push([req.method, req.url]);
    req.resume();
    if (mode === "timeout") return;
    if (mode === "disconnect") return req.socket.destroy();
    res.writeHead(mode === "5xx" ? 502 : 201, {
      "content-type": "application/json",
    });
    res.end(mode === "malformed" ? "{" : '{"fill":true}');
  });
  server.listen(4321, "127.0.0.1");
  await once(server, "listening");
  try {
    for (const [name, status] of [
      ["5xx", 502],
      ["invalid", 201],
      ["malformed", 201],
      ["disconnect", 503],
      ["timeout", 503],
    ]) {
      mode = name;
      const page = await browser.newPage();
      await play(page, name, status);
      await page.close();
      assert.deepEqual(calls.splice(0), [["POST", decision]]);
      await ledger(db);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

export async function continuity({
  db,
  seed,
  stopAds,
  startAds,
  checkStream,
  confirm,
}) {
  const browser = await chromium.launch();
  try {
    console.log("Chromium", browser.version());
    const empty = await browser.newPage();
    await play(empty, "empty", 201);
    await empty.close();
    await ledger(db);
    const campaign = await seed();
    await stopAds();
    await checkStream();
    const offline = await browser.newPage();
    await play(offline, "offline", 503);
    await offline.close();
    await ledger(db);
    await failures(browser, db);
    console.log("7 fallback cases, zero Oracle debits");
    await startAds();
    await checkStream();
    const page = await browser.newPage();
    const attempts = [];
    await page.route(origin + decision + "/confirm", async (route) => {
      const response = await route.fetch({ maxRedirects: 0 });
      assert.equal(response.status(), 201);
      const receipt = await response.json();
      const signed = route.request().postDataJSON();
      // Observe the commit from a separate session before losing the response.
      await ledger(db, signed.context.occurrence);
      attempts.push({ signed, receipt });
      if (attempts.length === 1) await route.abort("connectionreset");
      else await route.fulfill({ response });
    });
    const response = await play(page, "recovered", 201);
    const signed = response.request().postDataJSON();
    assert.equal((await response.json()).campaign, campaign.id);
    await page.close();
    assert.equal(attempts.length, 2);
    const receipt = attempts[0].receipt;
    assert.equal(receipt.state, "spent");
    assert.equal(receipt.duplicate, false);
    const duplicate = { ...receipt, duplicate: true };
    assert.deepEqual(attempts, [
      { signed, receipt },
      { signed, receipt: duplicate },
    ]);
    await stopAds();
    await checkStream();
    await startAds();
    await checkStream();
    assert.deepEqual(await confirm(signed), duplicate);
    await ledger(db, signed.context.occurrence);
    console.log(
      "Lost ACK, player retry and replay after Ads restart: one Oracle debit, 20000 micro-PLN",
    );
  } finally {
    await browser.close();
  }
}
