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
const fields = ["late", 1, "spot", 1000, 2000, "fast", 1, 10000, 10000, 100, 2];
const row = [9000, 9000, 1, null, null, ...fields];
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
test("fast recheck retains a bounded snapshot only while balances, contacts, revision and time match", async () => {
  const reuses = () => Number(scanMetrics().match(/reused_total (\d+)/)?.[1]);
  const before = reuses();
  assert.equal((await run(row)).hold?.stamp, 1501);
  assert.equal(reuses(), before + 1);
  assert.equal(
    (await run([9001, ...row.slice(1)], 1501, row, 3)).reason,
    "budget",
  );
  assert.equal(
    (await run([9000, 9001, ...row.slice(2)], 1501, row, 3)).reason,
    "daily",
  );
  assert.equal(
    (await run([9000, 9000, 2, ...row.slice(3)], 1501, row, 3)).reason,
    "cap",
  );
  assert.equal((await run(row, 2000, row, 3)).reason, "window");
  assert.equal((await run(row, 2500)).reason, "invalid_context");
  assert.equal(
    (await run([...row.slice(0, 7), null, ...row.slice(8)], 1501, row, 3))
      .reason,
    "inactive",
  );
  assert.equal(
    (await run([...row.slice(0, 6), 2, ...row.slice(7)])).result.fill,
    true,
  );
  assert.equal(reuses(), before + 1);
  assert.match(scanMetrics(), /pp_campaign_scans_total [1-9]/);
});
test("even pacing must be recomputed at locked time", async () => {
  const even = [
    4000,
    4000,
    0,
    null,
    null,
    ...fields.slice(0, 5),
    "even",
    ...fields.slice(6),
  ];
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
          0,
          0,
          0,
          null,
          null,
          String(i),
          ...fields.slice(1, 6),
          i === (scans ? 501 : 500) ? 10 : 1,
          10000,
          10000,
          i === 501 ? 90 : 100,
          2,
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
test("a ninth peer after locking invalidates the eight-row result and changes the winner", async () => {
  const locks: string[] = [];
  let scans = 0,
    rollbacks = 0;
  const tier = Array.from({ length: 8 }, (_, i) => [
    1000 + i,
    0,
    0,
    null,
    null,
    String(i),
    ...fields.slice(1),
  ]);
  const extra = [
    0,
    0,
    0,
    null,
    null,
    "new",
    ...fields.slice(1, 7),
    9900,
    ...fields.slice(8),
  ];
  const c = {
    async execute(sql: string, args: { id: string }) {
      if (sql.includes("with eligible")) {
        scans++;
        const entries =
          scans === 1
            ? tier.map((r) => [...r, 8])
            : scans % 2 === 0
              ? tier.map((r) => [...r, 9])
              : [...tier, extra];
        return {
          resultSet: { getRows: async () => entries, close: async () => {} },
        };
      }
      if (sql.includes("rollback to")) rollbacks++;
      if (sql.includes("for update")) locks.push(args.id);
      return { outBinds: { stamp: 1500 + locks.length } };
    },
  };
  const selected = await choose(c as unknown as db.Connection, request);
  assert.equal(selected.result.fill && selected.result.campaign, "new");
  assert.deepEqual(locks, ["0", "new"]);
  assert.equal(rollbacks, 1);
  assert.equal(scans, 5);
});

test("the optimistic Oracle probe limits the priority and budget prefix before tie hashing", async () => {
  const c = {
    async execute(sql: string) {
      if (!sql.includes("with eligible")) return { outBinds: { stamp: 1500 } };
      assert.match(
        sql,
        /order by r\.priority desc,\s*r\.budget desc fetch first 1 row with ties/i,
      );
      assert.doesNotMatch(sql, /count\(\*\) over/i);
      return {
        resultSet: {
          getRows: async () => [[0, ...row.slice(1)]],
          close: async () => {},
        },
      };
    },
  };
  assert.equal(
    (await choose(c as unknown as db.Connection, request)).result.fill,
    true,
  );
});
test("the omitted budget bound must be strictly below the winning gap even after locking", async () => {
  const cheap = [...row, 1, 999];
  const tied = [...row, 1, 1000];
  const c = {
    async execute(sql: string) {
      if (!sql.includes("with eligible")) return { outBinds: { stamp: 1500 } };
      const entries = ++reads === 1 ? [cheap] : reads === 2 ? [tied] : [row];
      return {
        resultSet: { getRows: async () => entries, close: async () => {} },
      };
    },
  };
  let reads = 0;
  assert.equal(
    (await choose(c as unknown as db.Connection, request)).result.fill,
    true,
  );
  assert.equal(reads, 3);
});
