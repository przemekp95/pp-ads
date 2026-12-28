import { chromium } from "playwright";
import assert from "node:assert/strict";
import { observe, checkBreak } from "../../tests/presented.mjs";
const browser = await chromium.launch();
const url = "http://127.0.0.1:18921";
try {
  const context = await browser.newContext();
  const pages = await Promise.all([context.newPage(), context.newPage()]);
  const results = await Promise.all(
    pages.map(async (p) => {
      p.on("pageerror", (e) => console.error(e.message));
      const segments = new Set();
      p.on("response", (r) => {
        if (r.ok() && new URL(r.url()).pathname.endsWith(".ts"))
          segments.add(r.url().split("?")[0]);
      });
      await p.goto(url);
      const frames = await p.locator("video").evaluateHandle(observe);
      const receipt = p
        .waitForResponse((r) => r.url().includes("/confirm?cue="), {
          timeout: 49000,
        })
        .then(async (r) => ({ ...(await r.json()), url: r.url() }))
        .catch(() => null);
      const joined = p
        .waitForResponse((r) => r.url().endsWith("/join"))
        .then((r) => r.json());
      await p.getByRole("button").click();
      const info = await joined;
      console.log("join", info.slot, info.fill);
      assert.equal(info.fill, true);
      await p.waitForFunction(
        () =>
          document.querySelector("video").dataset.sn &&
          document.querySelector("video").currentTime > 0,
        null,
        { timeout: 10000 },
      );
      return { receipt, segments, frames, id: info.id };
    }),
  );
  const sns = await Promise.all(
    pages.map((p) => p.locator("video").getAttribute("data-sn")),
  );
  console.log("sequence", sns);
  assert.ok(Math.abs(+sns[0] - sns[1]) <= 1);
  assert.notEqual(results[0].id, results[1].id);
  await Promise.all(
    results.map(async ({ receipt, segments }, i) => {
      const r = await receipt;
      console.log(
        "receipt",
        r?.state,
        r?.duplicate,
        segments.size,
        await pages[i].locator("output").innerText(),
      );
      assert.equal(r?.state, "spent");
      assert.equal(r.reconciled, true);
      assert.equal(r.duplicate, false);
      const replay = await pages[i].evaluate(
        async ({ url, id }) =>
          (
            await fetch(url, { method: "POST", headers: { "x-pp-viewer": id } })
          ).json(),
        { url: r.url, id: results[i].id },
      );
      assert.equal(replay.duplicate, true);
      assert.ok(segments.has(url + "/spot0.ts"));
      console.log("duplicate suppressed", i);
      await pages[i].waitForFunction(
        () => document.querySelector("video").dataset.asset?.startsWith("film"),
        null,
        { timeout: 18000 },
      );
      assert.equal([...segments].filter((s) => s.includes("/spot")).length, 5);
      const frames = results[i].frames;
      await pages[i].waitForFunction(
        (samples) => {
          const ad = samples.findIndex((f) => f.blue > 70);
          if (ad < 0) return false;
          const back = samples.find((f, n) => n > ad && f.blue < 60);
          return back && samples.at(-1).t - back.t >= 0.35;
        },
        frames,
        { timeout: 4000 },
      );
      console.log("film resumed", i, checkBreak(await frames.jsonValue()));
    }),
  );
} finally {
  await browser.close();
}
