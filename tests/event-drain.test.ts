import test from "node:test";
import assert from "node:assert/strict";
import db from "oracledb";
import { startEvents } from "../apps/api/ads/events.js";

test("local event worker can drain a burst of 96 without another checkout", async (t) => {
  let requested = 0,
    statement = "";
  t.mock.method(db, "getConnection", async () => ({
    async execute(sql: string) {
      statement = sql;
      return {
        resultSet: {
          async getRows(size: number) {
            requested = size;
            return [];
          },
          async close() {},
        },
      };
    },
    async commit() {},
    async close() {},
  }));
  const stop = startEvents();
  await stop();
  assert.equal(requested, 96);
  assert.match(statement, /index_asc\(o ad_event_ready\)/);
});

test("one empty SKIP LOCKED fetch does not stall new arrivals for 500 ms", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let polls = 0;
  let receipts = 0;
  t.mock.method(db, "getConnection", async () => ({
    async execute() {
      return {
        resultSet: {
          async getRows() {
            polls++;
            return polls === 2
              ? [["e", "t", "c", "AdReserved", 0, "pending", 0]]
              : [];
          },
          async close() {},
        },
      };
    },
    async executeMany() {
      receipts++;
    },
    async commit() {},
    async close() {},
  }));
  const stop = startEvents();
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  try {
    await flush();
    t.mock.timers.tick(10);
    await flush();
    assert.equal(receipts, 1);
    for (const delay of [10, 10, 20, 40, 80, 160, 320]) {
      t.mock.timers.tick(delay);
      await flush();
    }
    assert.equal(polls, 9);
    t.mock.timers.tick(499);
    await flush();
    assert.equal(polls, 9);
    t.mock.timers.tick(1);
    await flush();
    assert.equal(polls, 10);
  } finally {
    await stop();
  }
});
