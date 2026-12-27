import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import * as daily from "../apps/api/ads/daily-audit.js";

test("closed Warsaw day is measured from the next midnight, including DST", () => {
  assert.equal(
    daily.closeAfter("2026-03-29"),
    Date.parse("2026-03-31T22:00:00Z"),
  );
  assert.equal(
    daily.closeAfter("2026-10-25"),
    Date.parse("2026-10-27T23:00:00Z"),
  );
  assert.throws(() => daily.closeAfter("2026-02-29"));
});
test("signed daily audit separates modes, compares projection and individual holds", () => {
  const id = randomUUID(),
    key = randomBytes(32).toString("hex");
  const row = {
    playback: "csai",
    fills: 1,
    holds: 1,
    charges: 1,
    frames: 1,
    starts: 1,
    q1: 1,
    q2: 1,
    q3: 1,
    clicks: 1,
    completions: 1,
    errors: 0,
    reviews: 0,
    expected: 20000,
    debit: 20000,
    unresolved: 0,
    discrepancies: 0,
    daily: 40000,
    balance: 60000,
  };
  const run = (delta = {}) =>
    daily.dailyExport(
      id,
      "2026-03-29",
      [row, { ...row, playback: "ssai", ...delta }],
      key,
    );
  const r = run();
  assert.equal(r.reconciled, true);
  assert.equal(r.debit, 40000);
  assert.equal(r.balance, 60000);
  assert.equal(r.sha256, createHash("sha256").update(r.csv).digest("hex"));
  assert.equal(
    r.signature,
    createHmac("sha256", key).update(r.csv).digest("hex"),
  );
  assert.match(r.csv, /csai/);
  assert.match(r.csv, /ssai/);
  for (const delta of [
    { discrepancies: 1 },
    { debit: 10000 },
    { unresolved: 1 },
    { frames: 0 },
    { reviews: 1 },
    { fills: 0 },
  ])
    assert.equal(run(delta).reconciled, false);
  assert.equal(
    daily.dailyExport(id, "2026-03-29", [row], key).reconciled,
    false,
  );
  assert.throws(() => daily.dailyExport(id, "2026-03-29", [row], ""));
});
import { createHttp } from "../apps/api/main.js";
test("daily export rejects unauthenticated callers and campaign authors", async () => {
  process.env.PP_PROFILE = "local";
  process.env.AUTHOR_TOKEN = randomBytes(32).toString("hex");
  process.env.REVIEWER_TOKEN = randomBytes(32).toString("hex");
  const app = await createHttp("ads");
  try {
    await app.listen(0, "127.0.0.1");
    const url =
      (await app.getUrl()) +
      "/api/v1/campaigns/" +
      randomUUID() +
      "/daily/2026-03-29";
    assert.equal((await fetch(url)).status, 401);
    assert.equal(
      (
        await fetch(url, {
          headers: { authorization: "Bearer " + process.env.AUTHOR_TOKEN },
        })
      ).status,
      403,
    );
  } finally {
    await app.close();
  }
});
import { watchDays } from "../apps/api/ads/daily-batch.js";
test("daily operator runs once per Warsaw midnight with no omitted short DST day", async () => {
  const yielded: string[] = [];
  const times = ["2026-03-28T23:30Z", "2026-03-29T21:59Z", "2026-03-29T22:00Z"];
  const stop = new AbortController();
  await watchDays(
    stop.signal,
    async (day) => {
      yielded.push(day);
    },
    () => Date.parse(times.shift()!),
    async () => {
      if (!times.length) stop.abort();
    },
  );
  assert.deepEqual(yielded, ["2026-03-28", "2026-03-29"]);
});
import { auditDay } from "../apps/api/ads/daily-batch.js";
test("daily cursor retries an Oracle DDL snapshot failure once before output", async () => {
  let snapshots = 0,
    rollbacks = 0;
  const c = {
    execute: async (sql: string) => {
      if (sql.startsWith("set transaction")) {
        snapshots++;
        return {};
      }
      if (snapshots === 1)
        throw Object.assign(Error("DDL"), { errorNum: 1466 });
      return { resultSet: { getRows: async () => [], close: async () => {} } };
    },
    rollback: async () => {
      rollbacks++;
    },
  } as unknown as import("oracledb").Connection;
  await auditDay(c, "2026-03-29", () => assert.fail());
  assert.equal(rollbacks, 2);
  assert.equal(snapshots, 2);
});
