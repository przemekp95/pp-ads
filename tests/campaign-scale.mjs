import {
  revisionInsert,
  revisionBinds,
} from "../dist/apps/api/ads/house-row.js";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import { transaction } from "../dist/apps/api/ads/db.js";
import { migrateHouse, migrateDecisions } from "../dist/apps/api/ads/index.js";
import { fields } from "../dist/apps/api/ads/house-rules.js";
import { choose, reserve } from "../dist/apps/api/ads/reservations.js";

import { scanMetrics } from "../dist/apps/api/ads/candidate-scan.js";
const sizes = [500, 501, 502, 1000, 10000];
const id = (n) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const target = {
  publisher: "PP Stream",
  category: "scale",
  content: "orbita",
  placement: "pre-roll",
};
const spot = randomUUID();
const updated = new Date().toISOString();
function revision(n, overrides = {}) {
  const values = fields({
    ...target,
    name: "Scale",
    start: new Date(Date.now() - 60000).toISOString(),
    end: new Date(Date.now() + 3600000).toISOString(),
    priority: 10 + sizes.indexOf(n),
    cpm: 2001,
    budget: 20010,
    daily: 20010,
    pace: "fast",
    cap: 2,
    url: "https://pp.example/test",
    ...overrides,
  });
  return revisionBinds({
    ...values,
    id: id(n),
    spot,
    version: 1,
    status: "running",
    actor: "author",
    author: "author",
    updated,
  });
}
function context(category = target.category) {
  return {
    ...target,
    category,
    session: randomUUID(),
    scope: "session",
    occurrence: randomUUID(),
    rights: true,
    expires: Date.now() + 60000,
    maxSeconds: 10,
    codecs: ["vp9"],
  };
}

const close = await isolatedOracle();
try {
  await migrateHouse();
  await migrateDecisions();
  // Only the spot reference is used by the decision and reservation paths.
  await transaction((c) =>
    c.execute("insert into house_spot(id,video) values (:id,empty_blob())", {
      id: spot,
    }),
  );
  let count = 0;
  for (const n of sizes) {
    while (count < n) {
      const rows = Array.from(
        { length: Math.min(n - count, 500) },
        (_, i) => count + i + 1,
      );
      await transaction(async (c) => {
        await c.executeMany(
          "insert into house_campaign(id,version,author_id) values (:1,1,'author')",
          rows.map((k) => [id(k)]),
        );
        await c.executeMany(
          revisionInsert,
          rows.map((k) => revision(k)),
        );
      });
      count += rows.length;
    }
    const samples = [];
    let statements = 0,
      fetches = 0;
    let query, binds;

    for (let i = 0; i < 3; i++) {
      await transaction(async (c) => {
        const request = context();
        const start = performance.now();
        const measured = {
          async execute(sql, ...args) {
            statements++;
            const result = await c.execute(sql, ...args);
            if (!result.resultSet) return result;
            query = sql;
            binds = args[0];
            const cursor = result.resultSet;
            return {
              resultSet: {
                getRows(size) {
                  fetches++;
                  return cursor.getRows(size);
                },
                close() {
                  return cursor.close();
                },
              },
            };
          },
        };
        const choice = await choose(measured, request);
        samples.push(Number((performance.now() - start).toFixed(2)));
        assert.equal(
          choice.result.campaign,
          id(n),
          n + " campaigns: " + choice.reason,
        );
        assert.equal(choice.hold.micros, 20010);
      });
    }
    assert.equal(statements, 12);
    assert.equal(
      fetches,
      6,
      "a unique top priority must fit in one fetch per scan",
    );
    console.log(
      JSON.stringify({
        running: n,
        chooseMs: samples,
        statementsPerChoice: statements / 3,
        fetchesPerChoice: fetches / 3,
      }),
    );
    if (n === 10000)
      await transaction(async (c) => {
        await c.execute("explain plan for " + query, binds);
        const plan = await c.execute(
          "select distinct operation,options,object_name from plan_table where object_name like 'AD_HOLD%' or object_name like 'HOUSE_HEAD%' or object_name like 'HOUSE_TARGET%'",
        );
        console.log("Estimated plan", plan.rows);
      });
  }
  assert.match(scanMetrics(), /pp_campaign_scans_over_500_total 0\n/);
  assert.match(scanMetrics(), /pp_campaign_scan_max_rows 1\n/);
  const last = sizes.at(-1);
  const versions = new Map();
  async function replace(n, overrides) {
    const version = (versions.get(n) ?? 1) + 1;
    await transaction(async (c) => {
      await c.execute(revisionInsert, { ...revision(n, overrides), version });
      await c.execute("update house_campaign set version=:v where id=:id", {
        id: id(n),
        v: version,
      });
    });
    versions.set(n, version);
  }
  // An ineligible top tier cannot hide a valid lower tier.
  await replace(last, {
    priority: 14,
    start: "2090-01-01T00:00:00.000Z",
    end: "2091-01-01T00:00:00.000Z",
  });
  const future = performance.now();
  assert.equal(
    (await transaction((c) => choose(c, context()))).result.campaign,
    id(1000),
  );
  console.log("10k future ms", (performance.now() - future).toFixed(2));
  await replace(last, { priority: 14 });
  await replace(1, { priority: 14 });
  const request = context();
  const tie = (n) =>
    createHash("sha256").update(request.occurrence).update(id(n)).digest("hex");
  const expected = tie(1) < tie(last) ? 1 : last;
  assert.equal(
    (await transaction((c) => choose(c, request))).result.campaign,
    id(expected),
  );

  // All 10k equal. The expected winner is independent of cursor order.
  for (const n of [1, ...sizes]) await replace(n, { priority: 9 });
  // Same priority, distinct budget. Only the exact leading budget tie
  // needs occurrence-dependent hashing, even among 10k priority peers.
  await replace(last, { priority: 9, budget: 40020 });
  const started = performance.now();
  assert.equal(
    (await transaction((c) => choose(c, request))).result.campaign,
    id(last),
  );
  console.log("10k unique budget ms", (performance.now() - started).toFixed(2));
  assert.match(scanMetrics(), /pp_campaign_top_tier_max_rows 2\n/);
  await replace(last, { priority: 9 });
  let allWinner = 1;
  for (let n = 2; n <= last; n++) if (tie(n) < tie(allWinner)) allWinner = n;
  const startTie = performance.now();
  const tied = await transaction((c) => choose(c, request));
  const tieTime = performance.now() - startTie;
  assert.equal(tied.result.campaign, id(allWinner));
  console.log("10k tie ms", tieTime.toFixed(2));
  assert.match(scanMetrics(), /pp_campaign_top_tier_max_rows 9\n/);
  await transaction(async (c) => {
    await c.execute("savepoint tie_hold");
    try {
      const other = { ...request, occurrence: randomUUID() };
      await reserve(
        c,
        other,
        tied,
        createHash("sha256").update(other.occurrence).digest("hex"),
      );
      const retryStart = performance.now();
      const second = await choose(c, request);
      console.log(
        "10k held leader choose ms",
        (performance.now() - retryStart).toFixed(2),
      );
      let runnerUp = allWinner === 1 ? 2 : 1;
      for (let n = 1; n <= last; n++)
        if (n !== allWinner && tie(n) < tie(runnerUp)) runnerUp = n;
      assert.equal(second.result.campaign, id(runnerUp));
    } finally {
      await c.execute("rollback to tie_hold");
    }
  });
  // Only the last campaign matches this category. Its budget covers one hold.
  await replace(last, { category: "rare" });
  const before = scanMetrics().match(
    /pp_campaign_scans_over_500_total (\d+)/,
  )[1];
  const results = await Promise.all(
    [0, 1].map(() =>
      transaction(async (c) => {
        const ctx = context("rare");
        const choice = await choose(c, ctx);
        if (choice.result.fill)
          await reserve(
            c,
            ctx,
            choice,
            createHash("sha256").update(ctx.occurrence).digest("hex"),
          );
        return choice;
      }),
    ),
  );
  assert.deepEqual(
    results.filter((x) => x.result.fill).map((x) => x.result.campaign),
    [id(last)],
  );
  assert.ok(results.every((x) => x.reason !== "capacity"));
  assert.deepEqual(
    (
      await transaction((c) =>
        c.execute(
          "select count(*),sum(micros) from ad_hold where state='held'",
        ),
      )
    ).rows,
    [[1, 20010]],
  );
  assert.equal(
    scanMetrics().match(/pp_campaign_scans_over_500_total (\d+)/)[1],
    before,
  );
  console.log(scanMetrics());
} finally {
  await close();
}
