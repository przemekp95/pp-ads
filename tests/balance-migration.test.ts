import assert from "node:assert/strict";
import test from "node:test";
import type db from "oracledb";
import { migrateBalances } from "../apps/api/ads/balances.js";

function fixture(errorNum: number, valid = 2) {
  const writes: string[] = [];
  const connection = {
    async execute(sql: string) {
      if (sql.includes("from user_objects where"))
        return {
          rows: [
            ["TABLE", "AD_BALANCE"],
            ["TABLE", "AD_DAILY"],
            ["TRIGGER", "AD_HOLD_DELTA"],
            ["TRIGGER", "AD_SETTLEMENT_DELTA"],
          ],
        };
      if (sql.includes("from user_tab_columns")) return { rows: [] };
      if (sql.startsWith("alter table"))
        throw Object.assign(new Error("alter failed"), { errorNum });
      if (sql.includes("from user_triggers t join")) return { rows: [[valid]] };
      if (sql.includes("from user_triggers t"))
        return { rows: [["AD_HOLD_DELTA"]] };
      if (sql.includes("from user_errors"))
        return { rows: [["AD_HOLD_DELTA", 1, "invalid"]] };
      if (sql.startsWith("with expected")) return { rows: [] };
      writes.push(sql);
      return {};
    },
  } as unknown as db.Connection;
  return { connection, writes };
}

test("concurrent column creation resumes only the legacy trigger without rebuilding matching projections", async () => {
  const { connection, writes } = fixture(1430);
  await migrateBalances(connection);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /^create or replace trigger ad_hold_delta/i);
});
test("unexpected column failure stops migration", async () => {
  const { connection, writes } = fixture(1031);
  await assert.rejects(migrateBalances(connection), { errorNum: 1031 });
  assert.deepEqual(writes, []);
});
test("invalid triggers stop reconciliation and identify the broken trigger", async () => {
  const { connection, writes } = fixture(1430, 1);
  await assert.rejects(
    migrateBalances(connection),
    /Balance triggers unavailable .*AD_HOLD_DELTA/,
  );
  assert.equal(writes.length, 1);
});
