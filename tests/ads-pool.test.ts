import assert from "node:assert/strict";
import test from "node:test";
import db from "oracledb";
import { connect, closeAdsPool } from "../apps/api/ads/db.js";

for (const failing of [false, true]) {
  test(
    "Ads prepares all six sessions before serving, failure=" + failing,
    async (t) => {
      let leased = 0,
        peak = 0,
        calls = 0,
        closed = 0;
      const pool = {
        poolMax: 6,
        async getConnection() {
          calls++;
          if (failing && calls === 3) throw Error("unavailable");
          leased++;
          peak = Math.max(peak, leased);
          return {
            async close() {
              leased--;
            },
          };
        },
        async close() {
          closed++;
        },
      };
      t.mock.method(db, "createPool", async (options: db.PoolAttributes) => {
        assert.equal(options.poolMax, 6);
        return pool;
      });
      t.mock.method(db, "getConnection", async () => ({
        async execute() {},
        async commit() {},
        async close() {},
      }));
      try {
        if (failing) {
          await assert.rejects(connect(true), /unavailable/);
          assert.equal(closed, 1);
        } else {
          await connect(true);
          assert.equal(peak, 6);
        }
        assert.equal(leased, 0);
      } finally {
        await closeAdsPool();
      }
      assert.equal(closed, 1);
    },
  );
}

test("outbox polls skip empty commits and propagate failed writes", async (t) => {
  const { eventTransaction } = await import("../apps/api/ads/db.js");
  let commits = 0;
  let closed = 0;
  t.mock.method(db, "getConnection", async () => ({
    async close() {
      closed++;
    },
    async commit() {
      commits++;
    },
  }));
  for (const n of [0, 1])
    await eventTransaction(
      async () => n,
      (value) => value > 0,
    );
  await assert.rejects(
    eventTransaction(async () => {
      throw Error("failed");
    }),
    /failed/,
  );
  assert.equal(commits, 1);
  assert.equal(closed, 3);
});
