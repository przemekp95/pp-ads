import db from "oracledb";
import assert from "node:assert/strict";
import test from "node:test";
import {
  retryDelayMs,
  claimEvents,
  runEventBatch,
} from "../apps/api/ads/event-worker.js";

test("retry uses jitter with exponential growth and a hard ceiling", () => {
  assert.equal(
    retryDelayMs(1, () => 0),
    500,
  );
  assert.equal(
    retryDelayMs(1, () => 0.5),
    750,
  );
  assert.equal(
    retryDelayMs(4, () => 0),
    4000,
  );
  assert.equal(
    retryDelayMs(50, () => 0),
    30000,
  );
  assert.ok(retryDelayMs(50, () => 0.99999) <= 60000);
});

test("invalid claims never reach Oracle or invalidate retry bounds", async () => {
  for (const options of [
    { batchSize: 0 },
    { batchSize: 101 },
    { batchSize: 1.5 },
    { leaseSeconds: 0 },
    { maxAttempts: Infinity },
    { maxAttempts: 0 },
  ]) {
    await assert.rejects(claimEvents(options), RangeError);
    await assert.rejects(runEventBatch(options), RangeError);
  }
});

for (const size of [1, 100]) {
  test(`exhausted claims use a single audited batch for ${size} rows`, async (t) => {
    const rows = Array.from({ length: size }, (_, i) => [
      String(i),
      "t",
      "c",
      "AdReserved",
      5 + i,
      "processing",
      0,
    ]);
    const writes: unknown[][] = [];
    let calls = 0;
    const connection = {
      async execute() {
        calls++;
        return {
          resultSet: { getRows: async () => rows, close: async () => {} },
        };
      },
      async executeMany(sql: string, binds: unknown[]) {
        assert.match(sql, /status='dead'/);
        assert.match(sql, /insert into ad_event_history/i);
        writes.push(binds);
      },
      async commit() {},
      async close() {},
    };
    t.mock.method(db, "getConnection", async () => connection);
    assert.deepEqual(await claimEvents({ batchSize: size }), []);
    assert.equal(calls, 1);
    assert.deepEqual(writes, [
      rows.map(([id, , , , attempt]) => ({ id, attempt })),
    ]);
  });
}
