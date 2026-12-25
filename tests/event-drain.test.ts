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
