import test from "node:test";
import assert from "node:assert/strict";
import type db from "oracledb";
import { choose } from "../apps/api/ads/reservations.js";
import { scanMetrics } from "../apps/api/ads/candidate-scan.js";
const target = {
  publisher: "PP Stream",
  content: "film",
  category: "science",
  placement: "pre-roll",
};
const request = {
  ...target,
  session: "test",
  occurrence: "ad",
  scope: "session" as const,
  expires: 2500,
  rights: true,
  maxSeconds: 10,
  codecs: ["vp9"],
};
const payload = JSON.stringify({
  ...target,
  status: "running",
  id: "late",
  spot: "spot",
  version: 1,
  start: new Date(1000).toISOString(),
  end: new Date(2000).toISOString(),
  pace: "fast",
  priority: 1,
  budget: 10000,
  daily: 10000,
  cpm: 100,
  cap: 2,
});
const row = [payload, 9000, 9000, 1, null, null];
async function run(
  next: unknown[],
  stamp = 1501,
  first = row,
  expectedScans = 2,
) {
  let reads = 0,
    closes = 0;
  const c = {
    async execute(sql: string) {
      if (sql.includes("with eligible")) {
        const current = ++reads === 1 ? first : next;
        return {
          resultSet: {
            getRows: async () => [current],
            close: async () => {
              closes++;
            },
          },
        };
      }
      return { outBinds: { stamp: sql.includes("for update") ? stamp : 1500 } };
    },
  };
  try {
    return await choose(c as unknown as db.Connection, request);
  } finally {
    assert.equal(closes, reads);
    assert.equal(reads, expectedScans);
  }
}
test("fast recheck retains a bounded snapshot only while balances, contacts, payload and time match", async (t) => {
  const parse = t.mock.method(JSON, "parse");
  assert.equal((await run(row)).hold?.stamp, 1501);
  assert.equal(
    parse.mock.calls.filter((x) => x.arguments[0] === payload).length,
    1,
  );
  assert.equal(
    (await run([payload, 9001, ...row.slice(2)], 1501, row, 3)).reason,
    "budget",
  );
  assert.equal(
    (await run([payload, 9000, 9001, ...row.slice(3)], 1501, row, 3)).reason,
    "daily",
  );
  assert.equal(
    (await run([payload, 9000, 9000, 2, null, null], 1501, row, 3)).reason,
    "cap",
  );
  assert.equal((await run(row, 2000, row, 3)).reason, "window");
  assert.equal((await run(row, 2500)).reason, "invalid_context");
  await assert.rejects(run(["{", ...row.slice(1)]), SyntaxError);
  assert.match(scanMetrics(), /pp_campaign_scans_total [1-9]/);
});
test("even pacing must be recomputed at locked time", async () => {
  const even = [payload.replace('"fast"', '"even"'), 4000, 4000, 0, null, null];
  assert.equal((await run(even, 1000, even, 3)).reason, "pacing");
});
test("locked scan can change the winner after row 500 and releases the previous head", async () => {
  const locked: string[] = [];
  let scans = 0,
    rollbacks = 0;
  const c = {
    async execute(sql: string, args: { id: string }) {
      if (sql.includes("with eligible")) {
        let offset = 0;
        const entries = Array.from({ length: 502 }, (_, i) => [
          JSON.stringify({
            ...JSON.parse(payload),
            id: String(i),
            priority: i === (scans ? 501 : 500) ? 10 : 1,
            cpm: i === 501 ? 90 : 100,
          }),
          0,
          0,
          0,
          null,
          null,
        ]);
        scans++;
        return {
          resultSet: {
            getRows: async (size: number) => {
              assert.equal(size, 256);
              const rows = entries.slice(offset, offset + size);
              offset += size;
              return rows;
            },
            close: async () => {},
          },
        };
      }
      if (sql.includes("rollback to")) rollbacks++;
      if (sql.includes("for update")) locked.push(args.id);
      return { outBinds: { stamp: 1500 + locked.length } };
    },
  };
  const result = await choose(c as unknown as db.Connection, request);
  assert.equal(rollbacks, 1);
  assert.deepEqual(locked, ["500", "501"]);
  assert.equal(scans, 3);
  assert.deepEqual(result.hold, { micros: 900, stamp: 1502 });
});
test("a spent optimistic leader with peers requires full ranking on both reads", async () => {
  const leader = [...row, 2];
  assert.equal((await run(leader, 1501, leader, 4)).result.fill, true);
});
