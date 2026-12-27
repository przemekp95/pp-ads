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
  await reserve(
    connection,
    context,
    {
      result: { fill: true, campaign: "c", version: 1, spot: "v" },
      reason: "eligible",
      hold: { micros: 123, stamp: 1 },
    },
    "signature",
  );
  assert.equal(calls.length, 1);
  assert.match(calls[0], /insert into ad_choice/i);
  assert.match(calls[0], /insert into ad_hold/i);
  assert.match(calls[0], /insert into ad_outbox/i);
});

import { recordSettlement } from "../apps/api/ads/ledger.js";
test("lock and read a duplicate release in one round trip", async () => {
  let calls = 0;
  const c = {
    execute: async () => {
      calls++;
      return {
        outBinds: { stamp: 10, state: "released", expires: 20, applied: 0 },
        rows: [["released", 20]],
      };
    },
  } as unknown as db.Connection;
  assert.equal(await recordSettlement(c, "c", "o", "released"), true);
  assert.equal(calls, 1);
});

test("settlement checks and writes happen before releasing the campaign in one call", async () => {
  const sql: string[] = [];
  const c = {
    execute: async (statement: string) => {
      sql.push(statement);
      return {
        outBinds: { stamp: 10, state: "held", expires: 20, applied: 1 },
      };
    },
  } as unknown as db.Connection;
  assert.equal(await recordSettlement(c, "c", "o", "released"), false);
  assert.equal(sql.length, 1);
  assert.match(sql[0], /insert into ad_settlement/i);
  assert.doesNotMatch(sql[0], /\bcommit\b/i);
});

test("outbox takes the locked owner and batches settlement events", async () => {
  const sql: string[] = [];
  const c = {
    execute: async (statement: string, binds: Record<string, unknown>) => {
      sql.push(statement);
      if (statement.includes("AdReserved:"))
        assert.equal(binds.ownerId, "tenant");
      return {
        outBinds: { stamp: 10, state: "held", expires: 20, applied: 1 },
      };
    },
  } as unknown as db.Connection;
  await reserve(
    c,
    { occurrence: "o", expires: 20 } as BreakContext,
    {
      ownerId: "tenant",
      result: { fill: true, campaign: "c", version: 1, spot: "s" },
      hold: { stamp: 10, micros: 10 },
      reason: "eligible",
    },
    "fp",
  );
  assert.doesNotMatch(sql[0], /from house_campaign/i);
  await recordSettlement(c, "c", "o", "spent");
  assert.equal(sql[1].match(/insert into ad_outbox/gi)?.length, 1);
  assert.match(
    sql[1],
    /AdImpressionConfirmed.*from dual where :target='spent'/i,
  );
  assert.match(sql[1], /CampaignBudgetExhausted/);
  assert.doesNotMatch(sql[1], /\bcommit\b/i);
});
