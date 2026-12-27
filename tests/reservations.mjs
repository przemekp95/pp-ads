import { oracleMillis } from "../dist/apps/api/ads/clock.js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import db from "oracledb";
import { connect, transaction } from "../dist/apps/api/ads/db.js";
import {
  createHouse,
  updateHouse,
  migrateHouse,
} from "../dist/apps/api/ads/house-store.js";
import { advance } from "../dist/apps/api/ads/house-rules.js";
import { Decisions, migrateDecisions } from "../dist/apps/api/ads/decisions.js";
import { sign } from "../dist/packages/contracts/sign.js";
import { readFileSync } from "node:fs";
const api = new Decisions(),
  category = randomUUID();
const fields = {
  name: "Proof",
  publisher: "PP Stream",
  placement: "pre-roll",
  category,
  content: "orbita",
  start: new Date(Date.now() - 60000).toISOString(),
  end: new Date(Date.now() + 3600000).toISOString(),
  priority: 90,
  cpm: 2001,
  budget: 20010,
  daily: 20010,
  pace: "fast",
  cap: 2,
  url: "https://pp.example/test",
};
const ids = new Map();
async function change(h, action, data) {
  const next = await updateHouse(
    h.id,
    h.version,
    (x) =>
      advance(x, action, action === "approve" ? "reviewer" : "author", data),
    action === "spot" ? readFileSync(".local/media/spot.webm") : undefined,
  );
  ids.set(h.id, next);
  return next;
}
async function campaign(patch = {}) {
  let h = await createHouse({ ...fields, ...patch }, "author");
  ids.set(h.id, h);
  for (const a of ["spot", "approve", "start"]) h = await change(h, a);
  return h;
}
function issue(session = randomUUID(), scope = "session") {
  return sign(
    {
      publisher: fields.publisher,
      category,
      content: fields.content,
      placement: fields.placement,
      session,
      scope,
      occurrence: randomUUID(),
      rights: true,
      expires: Date.now() + 60000,
      maxSeconds: 10,
      codecs: ["vp9"],
    },
    process.env.ISSUER_KEY,
  );
}
async function measure(n) {
  const exec = db.Connection.prototype.execute;
  let databaseMs = 0;
  const spy = mock.method(
    db.Connection.prototype,
    "execute",
    async function (...args) {
      const t = performance.now();
      try {
        return await exec.apply(this, args);
      } finally {
        databaseMs += performance.now() - t;
      }
    },
  );
  const start = performance.now();
  try {
    const result = await api.select(issue());
    assert.equal(result.fill, true);
    const queries = spy.mock.callCount();
    console.log({
      n,
      queries,
      databaseMs,
      ms: performance.now() - start,
      bytes: JSON.stringify(result).length,
    });
    assert.equal(queries, 5);
    return queries;
  } finally {
    spy.mock.restore();
  }
}
const isolated = process.argv.includes("--isolated");
const close = isolated
  ? await (await import("../infra/federation/oracle.mjs")).isolatedOracle()
  : async () => db.getPool().close(0);
if (isolated)
  process.env.ISSUER_KEY = randomUUID().replaceAll("-", "").repeat(2);
else await connect();
try {
  await migrateHouse();
  await migrateDecisions();
  const last = await campaign();
  const fail = issue();
  const real = db.Connection.prototype.execute;
  const fault = mock.method(
    db.Connection.prototype,
    "execute",
    function (sql, ...args) {
      if (sql.includes("insert into ad_outbox"))
        sql = sql.replace(
          "insert into ad_outbox",
          "raise_application_error(-20066,'outbox failure'); insert into ad_outbox",
        );
      return real.call(this, sql, ...args);
    },
  );
  try {
    await assert.rejects(api.select(fail), /ORA-20066: outbox failure/);
  } finally {
    fault.mock.restore();
  }
  assert.deepEqual(
    await transaction(
      async (c) =>
        (
          await c.execute(
            "select occurrence from ad_choice where occurrence=:id",
            { id: fail.context.occurrence },
          )
        ).rows,
    ),
    [],
  );

  const requests = Array.from({ length: 100 }, () => issue());
  const waits = [];
  const acquire = db.getConnection.bind(db);
  const poolSpy = mock.method(db, "getConnection", async (...args) => {
    const start = performance.now();
    const c = await acquire(...args);
    waits.push(performance.now() - start);
    return c;
  });
  // Only for the bounded last-slot race. Record relative times, never binds.
  const history = [];
  const origin = performance.now();
  const locks = mock.method(
    db.Connection.prototype,
    "execute",
    async function (sql, ...args) {
      if (!sql.includes("from house_campaign where id=:id for update"))
        return real.call(this, sql, ...args);
      const start = performance.now() - origin;
      const result = await real.call(this, sql, ...args);
      history.push([start, performance.now() - origin]);
      return result;
    },
  );
  const results = await Promise.all(requests.map((s) => api.select(s))).finally(
    () => {
      locks.mock.restore();
      poolSpy.mock.restore();
    },
  );
  assert.ok(history.length > 0);
  console.log(JSON.stringify({ campaignLockCallsMs: history }));
  waits.sort((a, b) => a - b);
  console.log({
    pool: db.getPool().connectionsOpen,
    acquisitions: waits.length,
    p95WaitMs: waits[94],
  });
  assert.equal(waits.length, 100);
  assert.equal(results.filter((r) => r.fill).length, 1);
  const winner = results.findIndex((r) => r.fill);
  assert.deepEqual(await api.select(requests[winner]), results[winner]);
  const { choose } = await import("../dist/apps/api/ads/reservations.js");
  const now = requests[winner].context.expires + 5000;
  const skew = mock.method(Date, "now", () => now - 20000);
  try {
    await transaction(async (c) => {
      // Advance the database clock beyond the immutable deadline while the replica lags.
      const clocked = {
        execute(sql, ...args) {
          return c.execute(sql.replaceAll(oracleMillis, String(now)), ...args);
        },
      };
      const choice = await choose(clocked, issue().context);
      assert.equal(
        choice.result.fill,
        true,
        "expired hold must not consume budget on a slow replica",
      );
      await c.rollback();
    });
  } finally {
    skew.mock.restore();
  }
  const delayed = requests[winner];
  let expired = false;
  const clock = mock.method(
    Date,
    "now",
    () => delayed.context.expires - (expired ? 0 : 1),
  );
  const delayedRead = mock.method(
    db.Connection.prototype,
    "execute",
    async function (sql, ...args) {
      const response = await real.call(this, sql, ...args);
      if (sql.includes("a.fingerprint,a.outcome into :stamp")) expired = true;
      return response;
    },
  );
  try {
    await assert.rejects(async () => api.select(delayed), { status: 403 });
    assert.equal(expired, true);
  } finally {
    clock.mock.restore();
    delayedRead.mock.restore();
  }
  const audit = async (id) =>
    transaction(
      async (c) =>
        (
          await c.execute(
            "select count(*),sum(a.micros),count(o.occurrence) from ad_hold a left join ad_outbox o on a.occurrence=o.occurrence and o.event_type='AdReserved' where a.campaign_id=:id",
            { id },
          )
        ).rows[0],
    );
  assert.deepEqual(await audit(last.id), [1, 20010, 1]);
  let h = await change(last, "pause");
  await assert.rejects(
    change(h, "edit", { ...fields, cpm: 1000, budget: 20000, daily: 20000 }),
    { status: 409 },
  );
  h = await change(h, "edit", {
    ...fields,
    cpm: 1000,
    budget: 80000,
    daily: 40010,
  });
  assert.equal(h.status, "draft");
  h = await change(await change(h, "approve"), "start");
  const session = randomUUID();
  assert.equal((await api.select(issue(session, "none"))).fill, false);
  const race = await Promise.all(
    Array.from({ length: 12 }, () => api.select(issue(session))),
  );
  assert.equal(race.filter((r) => r.fill).length, 2);
  assert.equal((await api.select(issue())).fill, false);
  assert.deepEqual(await audit(h.id), [3, 40010, 3]);
  // The earlier reservation keeps its original price after the CPM edit.
  // Both the settled charge and the two outstanding holds constrain edits.
  await api.confirm(requests[winner]);
  const mixed = await transaction(
    async (c) =>
      (
        await c.execute(
          "select state, count(*), sum(micros) from ad_hold where campaign_id=:id group by state order by state",
          { id: h.id },
        )
      ).rows,
  );
  assert.deepEqual(mixed, [
    ["held", 2, 20000],
    ["spent", 1, 20010],
  ]);
  h = await change(h, "pause");
  await assert.rejects(
    change(h, "edit", { ...fields, cpm: 1000, budget: 80000, daily: 40009 }),
    { status: 409 },
  );
  h = await change(h, "edit", {
    ...fields,
    cpm: 1000,
    budget: 40010,
    daily: 40010,
  });
  assert.equal(h.budget, 40010);
  await change(await change(h, "approve"), "end");
  const roomy = { daily: 200100, budget: 200100 };
  const capped = await campaign({
    ...roomy,
    end: new Date(Date.now() + 90000000).toISOString(),
  });
  const hitsRequests = Array.from({ length: 10 }, () => issue(session));
  const hits = await Promise.all(hitsRequests.map((x) => api.select(x)));
  assert.equal(hits.filter((r) => r.fill).length, 2);
  assert.equal((await api.select(issue())).fill, true);
  const contacts = await transaction(
    async (c) =>
      (
        await c.execute(
          "select occurrence,created_ms from ad_hold where campaign_id=:id and session_id=:sid order by created_ms",
          { id: capped.id, sid: session },
        )
      ).rows,
  );
  assert.equal(contacts.length, 2);
  for (const [occurrence] of contacts)
    await api.confirm(
      hitsRequests.find((x) => x.context.occurrence === occurrence),
    );
  async function selectAt(stamp) {
    const shift = mock.method(
      db.Connection.prototype,
      "execute",
      function (sql, ...args) {
        return real.call(
          this,
          sql.replaceAll(oracleMillis, String(stamp)),
          ...args,
        );
      },
    );
    const replica = mock.method(Date, "now", () => stamp);
    try {
      return await api.select(issue(session));
    } finally {
      replica.mock.restore();
      shift.mock.restore();
    }
  }
  assert.equal((await selectAt(contacts[0][1] + 86300000)).fill, false);
  assert.equal((await selectAt(contacts[1][1] + 86400001)).fill, true);
  await change(capped, "end");
  const high = await campaign(),
    low = await campaign({ priority: 1 });
  const competing = await Promise.all([
    api.select(issue()),
    api.select(issue()),
  ]);
  assert.deepEqual(
    new Set(competing.map((r) => r.campaign)),
    new Set([high.id, low.id]),
  );
  await change(high, "end");
  await change(low, "end");
  const paced = await campaign({ ...roomy, pace: "even" });
  const { forecast } = await import("../dist/apps/api/ads/reservations.js");
  const shortfall = await transaction((c) =>
    forecast(c, paced.id, Date.parse(paced.updated) + 600000),
  );
  assert.equal(shortfall.underdelivery, true);
  assert.equal(shortfall.forecastMicros, 0);
  console.log("Low traffic", shortfall);

  assert.equal((await api.select(issue())).fill, true);
  assert.equal((await api.select(issue())).fill, false);
  const resumed = await change(await change(paced, "pause"), "start");
  assert.equal((await api.select(issue())).fill, true);
  assert.equal((await api.select(issue())).fill, false);
  await change(resumed, "end");

  const single = await campaign({ pace: "even" });
  assert.equal((await api.select(issue())).campaign, single.id);
  const paused = await change(single, "pause");
  assert.equal((await api.select(issue())).fill, false);
  const restarted = await change(paused, "start");
  await transaction(async (c) => {
    const [[origin, baseline, expiry]] = (
      await c.execute(
        `select b.origin_ms,b.baseline,a.expires_ms
         from ad_curve b join ad_hold a on a.campaign_id=b.campaign_id
         where b.campaign_id=:id and b.version=:v`,
        { id: restarted.id, v: restarted.version },
      )
    ).rows;
    assert.equal(baseline, 20010);
    assert.ok(origin < expiry && expiry < Date.parse(restarted.end));
    const before = await forecast(c, restarted.id, expiry - 1);
    assert.deepEqual(before, {
      targetMicros: 20010,
      spentMicros: 20010,
      forecastMicros: 20010,
      underdelivery: false,
    });
    const after = await forecast(c, restarted.id, expiry);
    assert.deepEqual(after, {
      targetMicros: 20010,
      spentMicros: 0,
      forecastMicros: 0,
      underdelivery: true,
    });
    console.log("Resumed campaign at hold expiry", after);
  });
  await change(restarted, "end");
  await campaign(roomy);
  const small = await measure(1);
  for (let i = 0; i < 7; i++) await campaign();
  assert.equal(await measure(8), small);
  console.log(
    "100 contenders: one hold and outbox, replay, repricing, daily ceiling OK",
  );
} finally {
  try {
    for (const h of ids.values())
      if (h.status === "running") await change(h, "end");
  } finally {
    await close();
  }
}
