import { checkReceipts } from "./hls-receipts.mjs";
import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch();
const offline = process.argv.includes("--offline");
try {
  const page = await browser.newPage();
  const receipts = [],
    segments = [];
  let session;
  const inject = process.argv.includes("--lost-ack");
  let committed = false;
  if (inject) {
    await page.route(
      "**/api/v1/decisions/confirm",
      async (route) => {
        const response = await route.fetch({ maxRedirects: 0, timeout: 1900 });
        committed =
          response.status() === 201 &&
          (await response.json()).state === "spent";
        await route.fulfill({ status: 503, body: "Unavailable" });
      },
      { times: 1 },
    );
  }
  page.on("request", (r) => {
    if (new URL(r.url()).pathname === "/api/v1/decisions/confirm")
      receipts.push(r);
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/v1/stream/hls") session = response;
    if (url.pathname.startsWith("/hls/")) segments.push(response.status());
  });
  await page.goto("http://127.0.0.1:4322/#lab-hls");
  // Playback may end before the final two bounded settlement attempts.
  const outcomes = await page.evaluateHandle(() => {
    const kinds = [];
    window.addEventListener("pp:player", ({ detail }) => {
      if (detail.reconciled === true) kinds.push(detail.kind);
    });
    return kinds;
  });
  // Sample presented frames independently of the player's billing callbacks.
  const rendered = await page.locator("video").evaluateHandle((video) => {
    const intervals = new Set();
    function frame(_, { mediaTime }) {
      intervals.add(Math.floor(mediaTime / 2));
      video.requestVideoFrameCallback(frame);
    }
    video.requestVideoFrameCallback(frame);
    return intervals;
  });
  await page.evaluate(() =>
    document.addEventListener(
      "playing",
      (e) => {
        e.target.playbackRate = 3;
      },
      true,
    ),
  );
  await page.getByRole("button", { name: "Odtwórz", exact: true }).click();
  await page
    .getByText("Koniec", { exact: true })
    .waitFor({ timeout: 40000 })
    .catch(async (e) => {
      console.log(
        (await page.locator("main").innerText()).slice(-350),
        session?.status(),
        segments.length,
        receipts.length,
      );
      throw e;
    });
  const data = await session.json();
  const expected = offline ? [] : ["pre", "mid", "post"];
  assert.deepEqual(
    data.breaks.map((x) => x.position),
    expected,
  );
  assert.equal(segments.length, offline ? 6 : 21);
  assert.ok(segments.every((s) => s === 200));
  assert.deepEqual(
    data.breaks.map(({ start, end }) => [start, end]),
    offline
      ? []
      : [
          [0, 10],
          [16, 26],
          [32, 42],
        ],
  );
  const intervals = await rendered.evaluate((seen) => [...seen]);
  assert.deepEqual(
    intervals,
    Array.from({ length: segments.length }, (_, i) => i),
  );
  console.log("Presented frames in", intervals.length, "two-second intervals");
  const settled = await page
    .waitForFunction(
      ({ outcomes, count }) => outcomes.length >= count,
      { outcomes, count: expected.length },
      { timeout: 4500 },
    )
    .then(
      () => true,
      () => false,
    );
  const attempts = await Promise.all(
    receipts.map(async (request) => {
      const response = await request.response();
      const status = response?.status() ?? 0;
      const signed = request.postDataJSON();
      const body = status === 201 ? await response.json() : undefined;
      return { signed, status, body };
    }),
  );
  for (const [i, a] of attempts.entries()) {
    const n = data.breaks.findIndex(
      (b) => b.signed.context.occurrence === a.signed.context.occurrence,
    );
    console.log(
      "HLS ACK",
      i + 1,
      "break",
      n + 1,
      "HTTP",
      a.status,
      "duplicate",
      a.body?.duplicate,
    );
  }
  const confirmed = checkReceipts(data.breaks, attempts);
  assert.ok(settled, "player did not reconcile every break");
  assert.deepEqual(
    await outcomes.evaluate((kinds) => [...kinds].sort()),
    expected.map((p) => p + "-roll").sort(),
  );
  if (inject) {
    assert.ok(committed, "fault must follow a committed debit");
    assert.equal(attempts[0].status, 503);
    assert.equal(confirmed[0].duplicate, true);
  }
  console.log(
    "HLS",
    segments.length,
    "segments",
    confirmed.length,
    "confirmed",
    attempts.length,
    "attempts",
  );
} finally {
  await browser.close();
}
