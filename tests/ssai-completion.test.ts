import test from "node:test";
import assert from "node:assert/strict";
import { frameEvents } from "../apps/admin/stream/FrameEvents.js";
import {
  classify,
  type PlaybackEvent,
} from "../apps/api/ads/playback-event.js";
import type { Signed } from "../packages/contracts/break.js";

for (const mediaMs of [9604, 9729]) {
  test(`SSAI completion sampled at ${mediaMs} ms stays unverified without retrying a review verdict`, async (t) => {
    const events: PlaybackEvent[] = [];
    t.mock.method(
      globalThis,
      "fetch",
      async (_path: string, init: RequestInit) => {
        const { event } = JSON.parse(String(init.body));
        events.push(event);
        return Response.json(
          event.type === "complete"
            ? { completed: false, verdict: "review", reason: "order" }
            : { state: "spent" },
        );
      },
    );
    const signed = {
      context: { evidence: "ssai", ssaiOffset: 16, maxSeconds: 10 },
    } as Signed;
    const tracker = frameEvents(
      signed,
      "ssai",
      16,
      26,
      false,
      "mid-roll",
      () => false,
    );
    const played = { length: 1, start: () => 0, end: () => 26 } as TimeRanges;
    for (const [ms, frames] of [
      [146, 123],
      [2688, 142],
      [5354, 162],
      [7521, 175],
      [mediaMs, 186],
    ]) {
      tracker.frame(
        {
          mediaTime: 16 + ms / 1000,
          presentedFrames: frames,
        } as VideoFrameCallbackMetadata,
        played,
      );
    }
    await tracker.finish();
    assert.equal(events.filter((e) => e.type === "first-frame").length, 1);
    const completions = events.filter((e) => e.type === "complete");
    assert.equal(completions.length, 1);
    const event = completions[0];
    assert.equal(event.mediaMs, mediaMs);
    const state = {
      created: 0,
      expires: event.atMs + 1000,
      now: event.atMs,
      state: "spent",
      duration: 10000,
      mode: "ssai",
      started: event.atMs - 10000,
      confirmed: event.atMs - 10000,
      previous: 7521,
      previousAt: event.atMs - 2400,
      lastFrames: 175,
      lastRank: 3,
      ssaiStart: event.atMs - 26000,
      ssaiOffset: 16,
    };
    assert.equal(classify(event, state), "order");
    assert.equal(classify({ ...event, mediaMs: 9750 }, state), null);
  });
}

import { confirmSpot } from "../apps/admin/stream/Playback.js";
test("lost completion ACK retries the identical event exactly once", async (t) => {
  const attempts: string[] = [];
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, init: RequestInit) => {
      if (path.endsWith("/confirm")) return Response.json({ state: "spent" });
      attempts.push(String(init.body));
      if (attempts.length === 1) throw Error("lost ACK");
      return Response.json({ completed: true, duplicate: true });
    },
  );
  const signed = { context: {} } as Signed;
  const finish = confirmSpot(
    signed,
    false,
    "mid-roll",
    () => false,
    () => ({ ...signed, event: { id: crypto.randomUUID() } }),
  );
  await finish();
  await finish();
  assert.equal(attempts.length, 2);
  assert.equal(attempts[0], attempts[1]);
});

for (const mode of ["csai", "ssai"] as const) {
  test(`${mode} retries the same lost start before quartiles`, async (t) => {
    const events: PlaybackEvent[] = [];
    t.mock.method(
      globalThis,
      "fetch",
      async (_path: string, init: RequestInit) => {
        const { event } = JSON.parse(String(init.body));
        events.push(event);
        if (event.type === "start" && events.length === 2)
          throw Error("offline");
        return Response.json({ state: "spent", completed: true });
      },
    );
    const tracker = frameEvents(
      { context: { evidence: mode, maxSeconds: 10, ssaiOffset: 0 } } as Signed,
      mode,
      0,
      10,
      false,
      "pre-roll",
      () => false,
    );
    const played = { length: 1, start: () => 0, end: () => 10 } as TimeRanges;
    for (const time of [0.1, 2.5, 5, 7.5, 9.95])
      tracker.frame(
        {
          mediaTime: time,
          presentedFrames: Math.ceil(time * 24),
        } as VideoFrameCallbackMetadata,
        played,
      );
    await tracker.finish();
    assert.deepEqual(
      events.map((e) => e.type),
      ["first-frame", "start", "start", "q1", "q2", "q3", "complete"],
    );
    assert.deepEqual(events[1], events[2]);
  });
}
