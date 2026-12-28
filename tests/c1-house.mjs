// node --import tsx tests/c1-house.mjs (after npm run media)
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { chromium } from "playwright";
import { companyFixture } from "../apps/api/c1/company.ts";
import { Moderation, sampleCreative } from "../apps/api/c1/moderation.ts";
import { CompanyResources } from "../apps/api/c1/resources.ts";

const root = mkdtempSync(join(tmpdir(), "c1-house-"));
try {
  const { directory, campaign, moderator, operator } = companyFixture();
  const files = new CompanyResources(directory, root);
  const gate = new Moderation(
    directory,
    { consume: () => assert.fail("house used paid coverage") },
    files,
  );
  const creative = sampleCreative({
    placement: "pre-roll",
    format: "video",
    period: "day",
    targeting: "all",
  });
  const { id, scope, context } = creative;
  files.put(campaign, id, readFileSync(".local/media/spot.webm"));
  const version = gate.house(operator, id, gate.submit(campaign, creative), 1);
  const ask = (requestId) =>
    gate.decide(campaign, { id, scope, version, context, requestId });
  const events = () =>
    gate.audit(campaign).filter((e) => e.action === "firstFrame");
  assert.equal(ask("pending").fill, false);
  gate.review(moderator, id, version, true, "owned fixture");
  const decision = ask("one");
  assert.ok(decision.house && decision.fill && decision.media);
  assert.equal(events().length, 0);
  assert.equal(ask("one").fill, false);
  assert.equal(ask("over").fill, false);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) => route.abort());
    await page.setContent("<video muted playsinline></video>");
    const frame = await page.evaluate(
      async (base64) => {
        const video = document.querySelector("video");
        const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
        video.src = URL.createObjectURL(
          new Blob([data], { type: "video/webm" }),
        );
        try {
          return await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => reject(Error("No frame")), 10000);
            video.requestVideoFrameCallback(
              (_, { presentedFrames, width, height, mediaTime }) => {
                clearTimeout(timeout);
                video.pause();
                resolve({ presentedFrames, width, height, mediaTime });
              },
            );
            video.play().catch(reject);
          });
        } finally {
          URL.revokeObjectURL(video.src);
        }
      },
      Buffer.from(await decision.media.arrayBuffer()).toString("base64"),
    );
    assert.ok(
      frame.presentedFrames >= 1 &&
        frame.width > 0 &&
        frame.height > 0 &&
        frame.mediaTime >= 0,
    );
    assert.equal(decision.firstFrame(), true);
    assert.equal(decision.firstFrame(), false);
    assert.deepEqual(
      events().map((e) => [e.id, e.version, e.requestId]),
      [[id, version, "one"]],
    );
    assert.ok(gate.audit(campaign).every((e) => e.orderId === undefined));
    const report = gate.report(campaign, id);
    assert.deepEqual(report, {
      house: true,
      approved: true,
      version,
      impressions: 1,
      paid: 0,
      revenue: 0,
      invoices: 0,
    });
    console.log(JSON.stringify({ frame, measured: events().length, report }));
  } finally {
    await browser.close();
  }
} finally {
  rmSync(root, { recursive: true, force: true });
}
