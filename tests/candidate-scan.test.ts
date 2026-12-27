import {
  hintKey,
  lookupHint,
  rememberHint,
} from "../apps/api/ads/candidate-hints.js";
import test from "node:test";
import assert from "node:assert/strict";
import type db from "oracledb";
import { choose } from "../apps/api/ads/reservations.js";
import { scanMetrics } from "../apps/api/ads/candidate-scan.js";
process.env.PP_ADS_HINT_CACHE = "0";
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
test("hints skip only preliminary scans, revalidate and recover stale heads", async (t) => {
  const previous = process.env.PP_ADS_HINT_CACHE;
  t.after(() => {
    if (previous === undefined) delete process.env.PP_ADS_HINT_CACHE;
    else process.env.PP_ADS_HINT_CACHE = previous;
  });
  process.env.PP_ADS_HINT_CACHE = "1";
  let rows = [row],
    now = 1500,
    missing = false;
  const calls: string[] = [];
  const c = {
    async execute(sql: string, binds: { id: string }) {
      if (sql.includes("with eligible")) {
        calls.push("scan");
        return {
          resultSet: { getRows: async () => rows, close: async () => {} },
        };
      }
      if (sql.includes("for update")) {
        calls.push(binds.id);

        if (missing) {
          missing = false;
          throw Object.assign(Error(), { errorNum: 1403 });
        }
      }
      if (sql.includes("rollback")) calls.push("release");
      if (sql.startsWith("select ")) return { rows: [[now]] };
      return { outBinds: { stamp: now } };
    },
  } as unknown as db.Connection;
  async function check(expected: string[], ctx = request) {
    calls.length = 0;
    const choice = await choose(c, ctx);
    assert.deepEqual(calls, expected);
    return choice;
  }
  const cold = ["scan", "late", "scan"];
  await check(cold);
  await check(["late", "scan"], {
    ...request,
    session: "other",
    occurrence: "next",
  });
  rows = [];
  assert.equal(
    (await check(["scan", "scan"], { ...request, category: "other" })).result
      .fill,
    false,
  );
  rows = [[...row.slice(0, 5), "new", ...fields.slice(1)]];
  await check(["late", "scan", "release", "new", "scan"]);
  missing = true;
  await check(["new", "release", "scan", "new", "scan"]);
  rows = [[9000, 9000, 2, null, null, ...rows[0].slice(5)]];
  assert.equal((await check(["new", "scan", "scan"])).reason, "cap");
  rows = [row];
  await check(cold);
  now += 5000;
  await check(["scan"]);
  assert.match(scanMetrics(), /pp_campaign_hint_hits_total [1-9]/);
});

test("prediction keys isolate targeting, bound memory and expire on Oracle time", (t) => {
  assert.equal(hintKey(request), undefined);
  process.env.PP_ADS_HINT_CACHE = "1";
  t.after(() => {
    process.env.PP_ADS_HINT_CACHE = "0";
  });
  const key = hintKey(request);
  assert.ok(key);
  for (const field of Object.keys(target)) {
    assert.notEqual(hintKey({ ...request, [field]: "different" }), key);
  }
  assert.equal(hintKey({ ...request, rights: false }), undefined);
  assert.equal(hintKey({ ...request, content: "x".repeat(1025) }), undefined);
  rememberHint(key, "a", 100);
  assert.equal(lookupHint(key, 1099), "a");
  assert.equal(lookupHint(key, 1100), undefined);
  for (let i = 0; i < 257; i++) rememberHint(String(i), "a", 100);
  assert.equal(lookupHint("0", 101), undefined);
  assert.equal(lookupHint("1", 101), "a");
  assert.match(scanMetrics(), /pp_campaign_hint_entries 256\n/);
});

test("cold selection retries only busy head locks and rechecks under the new lock", async () => {
  const calls: string[] = [];
  const c = {
    async execute(sql: string, binds: { fp?: string }) {
      if (sql.includes("with eligible")) {
        calls.push("scan");
        return {
          resultSet: { getRows: async () => [row], close: async () => {} },
        };
      }
      if (sql.includes("for update")) {
        assert.match(sql, /insert into ad_choice[\s\S]*for update/i);
        assert.equal(binds.fp, "retry-signature");
        calls.push(sql.includes("nowait") ? "nowait" : "wait");
        if (calls.length === 2)
          throw Object.assign(Error("busy"), { errorNum: 54 });
        return { outBinds: { stamp: 1503 } };
      }
      throw Error("unexpected SQL");
    },
  };
  const picked = await choose(
    c as unknown as db.Connection,
    request,
    1500,
    "retry-signature",
  );
  assert.equal(picked.hold?.stamp, 1503);
  assert.deepEqual(calls, ["scan", "wait", "nowait", "scan"]);
});

test("persistent contention stays bounded and unrelated Oracle errors propagate", async () => {
  for (const errorNum of [54, 30006, 60]) {
    const failure = Object.assign(Error("Oracle"), { errorNum });
    let attempts = 0;
    const c = {
      async execute(sql: string) {
        if (sql.includes("with eligible"))
          return {
            resultSet: { getRows: async () => [row], close: async () => {} },
          };
        assert.match(sql, /for update/);
        attempts++;
        throw failure;
      },
    };
    await assert.rejects(
      choose(c as unknown as db.Connection, request, 1500),
      (e: unknown) =>
        errorNum === 60
          ? e === failure
          : (e as { status: number }).status === 503,
    );
    assert.equal(attempts, errorNum === 60 ? 1 : 5);
  }
});

test("stage once before the lock, discard a stale version and reprice", async (t) => {
  const old = process.env.PP_ADS_HINT_CACHE;
  process.env.PP_ADS_HINT_CACHE = "1";
  t.after(() => {
    if (old === undefined) delete process.env.PP_ADS_HINT_CACHE;
    else process.env.PP_ADS_HINT_CACHE = old;
  });
  const ctx = { ...request, content: "staged" };
  const calls: string[] = [];
  let version = 1;
  const c = {
    async execute(sql: string) {
      if (sql.includes("with eligible")) {
        const current = [...row];
        current[6] = version;
        return {
          resultSet: { getRows: async () => [current], close: async () => {} },
        };
      }
      if (sql.includes("insert into ad_choice")) {
        assert.match(sql, /insert into ad_choice[\s\S]*for update/i);
        assert.doesNotMatch(sql, /\bcommit\b/i);
        calls.push("insert");
      }
      if (sql.includes("for update")) calls.push("lock");
      if (sql.includes("rollback")) calls.push("rollback");
      if (sql.includes("insert into ad_hold")) calls.push("hold");
      if (sql.startsWith("select ")) return { rows: [[1500]] };
      return { outBinds: { stamp: 1500 } };
    },
  } as unknown as db.Connection;
  const { reserve } = await import("../apps/api/ads/reservations.js");
  const first = await choose(c, ctx, 1500, "sig");
  await reserve(c, ctx, first, "sig");
  assert.deepEqual(calls, ["insert", "lock", "hold"]);
  calls.length = 0;
  version = 2;
  const next = await choose(c, { ...ctx, occurrence: "next" }, 1500, "sig2");
  assert.deepEqual(calls, ["insert", "lock", "rollback", "insert", "lock"]);
  assert.ok(next.result.fill && next.result.version === 2);
});
