import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";

import db from "oracledb";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { oracleMillis } from "../dist/apps/api/ads/clock.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import { Decisions, migrateDecisions } from "../dist/apps/api/ads/decisions.js";
import { migrateHouse } from "../dist/apps/api/ads/house-store.js";
import { sign } from "../dist/packages/contracts/sign.js";
import { seedCampaign } from "./ads-fixture.mjs";

const api = new Decisions();
const cost = 20000,
  budget = 11383 * cost,
  daily = 128 * cost;
const sessions = Array.from({ length: 100 }, () => randomUUID());
let seed = 120013;
function request(width) {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return sign(
    {
      publisher: "PP Stream",
      category: "science",
      content: "orbita",
      placement: "pre-roll",
      session: sessions[(seed >>> 8) % width],
      scope: "session",
      occurrence: randomUUID(),
      rights: true,
      expires: Date.now() + 60000,
      maxSeconds: 10,
      codecs: ["vp9"],
    },
    process.env.ISSUER_KEY,
  );
}

async function audit(total, days) {
  await transaction(async (c) => {
    async function one(sql) {
      return (await c.execute(sql)).rows[0];
    }
    assert.deepEqual(
      await one(
        "select spent_micros,debit_micros,mismatches,hold_count,settlement_count from ad_balance where campaign_id='million'",
      ),
      [total * cost, total * cost, 0, total, total],
    );
    assert.deepEqual(
      await one("select sum(spent_micros),max(spent_micros) from ad_daily"),
      [total * cost, daily],
    );
    assert.deepEqual(
      await one("select count(*),sum(micros) from ad_hold where state='spent'"),
      [total, total * cost],
    );
    assert.deepEqual(
      await one("select count(*) from ad_outbox where event_type='AdReserved'"),
      [total],
    );
    assert.deepEqual(
      await one(
        "select count(*) from (select created_ms,lag(created_ms,2) over(partition by session_id order by created_ms, occurrence) prev_ms from ad_hold) where created_ms-prev_ms<86400000",
      ),
      [0],
    );
    assert.deepEqual(await one("select count(*) from ad_choice"), [
      days * 10000,
    ]);
  });
}

// Keep each day's holds pending until every decision has been made.
// Alternate a binding daily budget with a binding two-contact session cap.
async function exercise() {
  const execute = db.Connection.prototype.execute;
  let locks = 0,
    maxLockCallMs = 0;
  let now = Date.parse("2026-01-01T12:00Z");
  // This isolated process must not retain one spy record per database call.
  const realNow = Date.now;
  Date.now = () => now;
  db.Connection.prototype.execute = function (sql, ...args) {
    const start = performance.now();
    const pending = execute.call(
      this,
      sql.replaceAll(oracleMillis, String(now)),
      ...args,
    );
    if (!sql.includes("for update")) return pending;
    locks++;
    return pending.finally(() => {
      maxLockCallMs = Math.max(maxLockCallMs, performance.now() - start);
    });
  };
  let total = 0;
  try {
    for (let day = 1; day <= 100; day++, now += 86400000) {
      locks = 0;
      maxLockCallMs = 0;
      const width = day % 2 ? 100 : 50;
      const winners = [];
      const hits = new Map();
      for (let i = 0; i < 10000; i += 20) {
        const requests = Array.from({ length: 20 }, () => request(width));
        const results = await Promise.all(requests.map((x) => api.select(x)));
        results.forEach((result, index) => {
          if (!result.fill) return;
          const signed = requests[index],
            key = signed.context.session;
          hits.set(key, (hits.get(key) ?? 0) + 1);
          assert.ok(hits.get(key) <= 2);
          winners.push(signed);
        });
      }
      const expected = Math.min(2 * width, daily / cost, budget / cost - total);
      assert.equal(winners.length, expected);
      for (const signed of winners) await api.confirm(signed);
      total += expected;
      assert.ok(total * cost <= budget);
      console.log(
        JSON.stringify({
          day,
          operations: day * 10000,
          total,
          seed,
          locks,
          maxLockCallMs,
        }),
      );
      if (day === 1 || day % 10 === 0) await audit(total, day);
    }
    assert.equal(total * cost, budget);
  } finally {
    db.Connection.prototype.execute = execute;
    Date.now = realNow;
  }
}

const close = await isolatedOracle();
try {
  process.env.ISSUER_KEY = randomBytes(32).toString("hex");
  await migrateHouse();
  await migrateDecisions();
  await transaction((c) =>
    seedCampaign(c, "million", "pp-solutions", { budget, daily }),
  );
  await exercise();
} finally {
  await close();
}
