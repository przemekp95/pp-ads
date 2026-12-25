import test from "node:test";
import assert from "node:assert/strict";
import {
  observeEventBatch,
  eventMetrics,
} from "../apps/api/ads/event-monitor.js";

test("worker metrics separate live depth, attempts and failures without leaking payload", async (t) => {
  const before = { ...process.env };
  t.after(() => {
    process.env = before;
  });
  process.env.PP_PROFILE = "local";
  process.env.PP_PROOF = "1";
  const logs = t.mock.method(console, "info", () => {});
  const result = {
    claimed: 4,
    acked: 1,
    retried: 1,
    dead: 1,
    stale: 1,
    fallback: true,
    secret: "private",
  };
  assert.equal(await observeEventBatch(async () => result), result);
  const error = new Error("private");
  await assert.rejects(
    observeEventBatch(async () => {
      throw error;
    }),
    error,
  );
  const samples = await eventMetrics(async () => [7, 2, 3, 4, 91, 135]);
  assert.match(samples, /pp_outbox_pending 7\n/);
  assert.match(samples, /pp_outbox_dead 4\n/);
  assert.match(samples, /pp_outbox_due_seconds 91\n/);
  assert.match(samples, /pp_outbox_oldest_seconds 135\n/);
  for (const key of [
    "acked",
    "retried",
    "stale",
    "dead",
    "failed_batches",
    "fallback_batches",
  ])
    assert.ok(samples.includes("pp_outbox_" + key + "_total 1\n"));
  assert.equal(logs.mock.calls.length, 2);
  assert.doesNotMatch(
    JSON.stringify(logs.mock.calls.map((x) => x.arguments)) + samples,
    /private|secret/,
  );
  const failed = await eventMetrics(async () => {
    throw error;
  });
  assert.match(failed, /pp_outbox_snapshot_ok 0/);
  assert.doesNotMatch(failed, /pp_outbox_pending/);
});
