import assert from "node:assert/strict";
import test from "node:test";
import db from "oracledb";
import { refreshReports } from "../apps/api/ads/reporting.js";

test("report publishing never reads hold or settlement history", async (t) => {
  const calls: string[] = [];
  t.mock.method(db, "getConnection", async () => ({
    async execute(sql: string) {
      calls.push(sql);
    },
    async commit() {},
    async close() {},
  }));
  await refreshReports();
  assert.equal(calls.length, 1);
  assert.doesNotMatch(calls[0], /\bad_(hold|settlement)\b/i);
  assert.match(calls[0], /\bad_balance\b/i);
});
