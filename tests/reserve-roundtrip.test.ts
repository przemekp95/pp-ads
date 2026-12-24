import test from "node:test";
import assert from "node:assert/strict";
import type db from "oracledb";
import { reserve } from "../apps/api/ads/reservations.js";
import type { BreakContext } from "../packages/contracts/break.js";

test("one database call records the priced hold and its outbox event", async () => {
  const calls: string[] = [];
  const connection = {
    execute: async (sql: string) => {
      calls.push(sql);
    },
  } as unknown as db.Connection;
  const context = {
    occurrence: "o",
    session: "s",
    expires: 60000,
  } as BreakContext;
  await reserve(connection, context, {
    result: { fill: true, campaign: "c", version: 1, spot: "v" },
    reason: "eligible",
    hold: { micros: 123, stamp: 1 },
  });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /insert into ad_hold/i);
  assert.match(calls[0], /insert into ad_outbox/i);
});
