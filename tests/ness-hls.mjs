import { chromium } from "playwright";
import assert from "node:assert/strict";
const browser = await chromium.launch();
const offline = process.argv.includes("--offline");
try {
  const page = await browser.newPage();
  const receipts = [],
    segments = [];
  let session;
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (url.pathname === "/api/v1/stream/hls") session = response;
    if (url.pathname.startsWith("/hls/")) segments.push(response.status());
    if (url.pathname.endsWith("/confirm")) receipts.push(response);
  });
  await page.goto("http://127.0.0.1:4322/#lab-hls");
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
  assert.equal(receipts.length, expected.length);
  for (const [i, r] of receipts.entries()) {
    const receipt = await r.json();
    assert.equal(receipt.state, "spent");
    assert.equal(receipt.reconciled, true);
    assert.equal(receipt.duplicate, false);
    assert.equal(
      r.request().postDataJSON().context.placement,
      expected[i] + "-roll",
    );
    console.log(expected[i], receipt.count, receipt.spentMicros);
  }
  console.log("HLS", segments.length, "segments", receipts.length, "confirmed");
} finally {
  await browser.close();
}
