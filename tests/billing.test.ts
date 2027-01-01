import test from "node:test";
import assert from "node:assert/strict";
import { createHttp } from "../apps/api/main.js";
import type { Signed } from "../packages/contracts/break.js";

test("SSAI receipt reports time relative to the spot, retaining the original ticket", async () => {
  const { playbackReceipt } = await import("../apps/admin/stream/receipt.js");
  const signed = {
    context: { evidence: "ssai", ssaiOffset: 16, maxSeconds: 10 },
    signature: "test",
  } as Signed;
  const body = playbackReceipt(
    signed,
    "ssai",
    { mediaTime: 16.125, presentedFrames: 301 } as VideoFrameCallbackMetadata,
    16,
  );
  assert.equal(body.event.mediaMs, 125);
  assert.equal(body.event.frames, 301);
  assert.equal(body.event.type, "first-frame");
  assert.equal(body.event.source, "player");
  assert.equal(body.event.mode, "ssai");
  assert.ok(!("event" in signed));
});
test("unsigned playback telemetry is refused", async (t) => {
  const app = await createHttp("ads");
  t.after(() => app.close());
  await app.listen(0, "127.0.0.1");
  const origin = await app.getUrl();
  const response = await fetch(`${origin}/api/v1/decisions/events`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(response.status, 403);
});
test("first-frame requires live player evidence and a plausible media clock, quartiles require start", async () => {
  const { classify } = await import("../apps/api/ads/playback-event.js");
  const snapshot = {
    created: 1000,
    expires: 60000,
    now: 2500,
    state: "held",
    duration: 10000,
    mode: "csai",
    started: null,
    confirmed: null,
    previous: null,
    previousAt: null,
  };
  const frame = {
    id: crypto.randomUUID(),
    source: "player",
    type: "first-frame",
    atMs: 2400,
    mediaMs: 120,
    frames: 3,
    automated: false,
    mode: "csai",
  };
  assert.equal(classify(frame, snapshot), null);
  for (const invalid of [
    { source: "server" },
    { automated: true },
    { frames: 0 },
    { mediaMs: 6000 },
    { atMs: 10000 },
    { atMs: 999 },
    { mode: "ssai" },
  ])
    assert.ok(classify({ ...frame, ...invalid }, snapshot));
  const quarter = { ...frame, type: "q1" as const, mediaMs: 2500 };
  assert.equal(classify(quarter, snapshot), "before-frame");
  assert.equal(
    classify(quarter, { ...snapshot, confirmed: 2000 }),
    "before-start",
  );
  assert.ok(classify(frame, { ...snapshot, now: 60000 }));
  assert.ok(classify(frame, { ...snapshot, state: "released" }));
});
test("a callback outside the signed SSAI slot cannot be clamped to a first frame", async () => {
  const { playbackReceipt } = await import("../apps/admin/stream/receipt.js");
  const signed = {
    context: { evidence: "ssai", ssaiOffset: 16 },
    signature: "test",
  } as Signed;
  const callback = {
    mediaTime: 15.9,
    presentedFrames: 301,
  } as VideoFrameCallbackMetadata;
  assert.throws(() => playbackReceipt(signed, "ssai", callback, 16));
  assert.throws(() => playbackReceipt(signed, "ssai", callback, 15));
});
test("a late start and out-of-order clock cannot legitimize a later milestone", async () => {
  const { classify } = await import("../apps/api/ads/playback-event.js");
  const snapshot = {
    created: 1,
    expires: 60000,
    now: 9000,
    state: "spent",
    duration: 10000,
    mode: "csai",
    started: 120,
    confirmed: 110,
    previous: 2500,
    previousAt: 7000,
  };
  const e = {
    id: crypto.randomUUID(),
    source: "player",
    type: "q2",
    atMs: 6500,
    mediaMs: 5000,
    frames: 124,
    automated: false,
    mode: "csai",
  };
  assert.ok(classify(e, snapshot));
  assert.ok(classify({ ...e, type: "start" }, snapshot));
  assert.equal(classify({ ...e, atMs: 8100 }, snapshot), null);
});
test("signed SSAI offset and elapsed time bound evidence even with synthetic acceleration", async () => {
  const { classify } = await import("../apps/api/ads/playback-event.js");
  const snapshot = {
    created: 1000,
    expires: 153000,
    now: 2000,
    state: "held",
    duration: 10000,
    mode: "ssai",
    started: null,
    confirmed: null,
    previous: null,
    previousAt: null,
    ssaiStart: 1000,
    ssaiOffset: 32,
  };
  const e = {
    id: crypto.randomUUID(),
    source: "player",
    type: "first-frame",
    atMs: 2000,
    mediaMs: 0,
    frames: 124,
    automated: false,
    mode: "ssai",
  };
  assert.equal(classify(e, snapshot), "before-slot");
  assert.equal(
    classify({ ...e, automated: true }, snapshot, true),
    "before-slot",
  );
  assert.equal(
    classify(
      { ...e, atMs: 5000, automated: true },
      { ...snapshot, now: 5000 },
      true,
    ),
    null,
  );
  assert.equal(
    classify({ ...e, atMs: 5000 }, { ...snapshot, now: 5000 }, true),
    "before-slot",
  );
  assert.equal(
    classify({ ...e, atMs: 33000 }, { ...snapshot, now: 33000 }),
    null,
  );
});
test("reject impossible completion and milestones at or after the final frame", async () => {
  const { classify } = await import("../apps/api/ads/playback-event.js");
  const snapshot = {
    created: 1000,
    expires: 60000,
    now: 11000,
    state: "spent",
    duration: 10000,
    mode: "csai",
    started: 1000,
    confirmed: 1000,
    previous: null,
    previousAt: null,
    lastFrames: 1,
    lastRank: 0,
  };
  const e = {
    id: crypto.randomUUID(),
    source: "player",
    type: "complete",
    atMs: 1000,
    mediaMs: 10000,
    frames: 1,
    automated: false,
    mode: "csai",
  };
  assert.ok(classify(e, snapshot));
  assert.ok(classify({ ...e, atMs: 11000 }, snapshot));
  assert.ok(classify({ ...e, atMs: 1200, frames: 200 }, snapshot));
  assert.equal(classify({ ...e, atMs: 11000, frames: 220 }, snapshot), null);
  assert.ok(
    classify(
      { ...e, type: "q1", atMs: 11000, frames: 221 },
      { ...snapshot, lastRank: 4, previousAt: 10900, previous: 10000 },
    ),
  );
});
