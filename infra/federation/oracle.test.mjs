import db from "oracledb";
import { isolatedOracle } from "./oracle.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  createHouse,
  getHouse,
  listHouse,
  readSpot,
  updateHouse,
  migrateHouse,
} from "./.compiled/apps/api/ads/house-store.js";
import { transaction } from "./.compiled/apps/api/ads/db.js";
import { randomUUID } from "node:crypto";
const fields = {
  name: "Orbita",
  publisher: "PP",
  placement: "pre",
  category: "science",
  content: "orbita",
  start: "2030-01-01T00:00:00.000Z",
  end: "2030-02-01T00:00:00.000Z",
  priority: 1,
  cpm: 2000,
  budget: 100000,
  daily: 20000,
  pace: "even",
  cap: 1,
  url: "https://pp.example/test",
};
test("Oracle campaign owners scope every direct, historical and locked read", async (t) => {
  t.after(await isolatedOracle());
  await transaction((c) =>
    c.execute(
      "create table house_campaign (id varchar2(36) primary key, created_seq number generated always as identity unique,version number not null)",
    ),
  );
  await transaction((c) =>
    c.execute("insert into house_campaign(id,version) values ('legacy',1)"),
  );
  const legacy = {
    ...fields,
    id: "legacy",
    version: 1,
    spot: null,
    actor: "actor",
    author: "actor",
    updated: fields.start,
    status: "draft",
  };
  await transaction(async (c) => {
    await c.execute(
      "create table house_revision(campaign_id varchar2(36) references house_campaign(id),version number not null,spot_id varchar2(36),payload clob not null check(payload is json),primary key(campaign_id,version))",
    );
    await c.execute(
      "insert into house_revision values ('legacy',1,null,:data)",
      { data: JSON.stringify(legacy) },
    );
  });
  await migrateHouse();
  await migrateHouse();
  assert.equal(
    await transaction(
      async (c) =>
        (
          await c.execute(
            "select tenant_id from house_campaign where id='legacy'",
          )
        ).rows[0][0],
    ),
    "pp-solutions",
  );
  const a = await createHouse({ ...fields, name: "A" }, "actor", "a");
  const b = await createHouse({ ...fields, name: "B" }, "actor", "b");
  assert.deepEqual(await listHouse(0, 20, undefined, "a"), [a]);
  assert.deepEqual(await listHouse(0, 20, undefined, "b"), [b]);
  assert.deepEqual(await listHouse(0, 20), [legacy]);
  await updateHouse(
    a.id,
    1,
    (h) => ({ ...h, version: 2, spot: randomUUID() }),
    Buffer.from("proof"),
    "a",
  );
  assert.equal((await readSpot(a.id, "a")).toString(), "proof");
  for (const read of [
    () => getHouse(a.id, "b"),
    () => listHouse(0, 20, a.id, "b"),
    () => readSpot(a.id, "b"),
    () => updateHouse(a.id, 2, (h) => ({ ...h, version: 3 }), undefined, "b"),
  ])
    await assert.rejects(read(), { status: 404 });
  assert.equal((await getHouse(a.id, "a")).version, 2);
});
test("real HTTP session is single-use, tenant scoped and revocable", async (t) => {
  process.env.PP_PROFILE = "local";
  t.after(await isolatedOracle());
  await migrateHouse();
  const { createHttp } = await import("./.compiled/apps/api/main.js");
  const app = await createHttp("ads");
  let verifiedGrant;
  app.use("/api/v1/federation/finish", (_req, res, next) => {
    res.locals.verifiedGrant = verifiedGrant;
    next();
  });
  await app.listen(0, "127.0.0.1");
  t.after(() => app.close());
  const origin = await app.getUrl();
  const root = origin + "/api/v1/";
  const send = (path, body, cookie = "", otherOrigin = origin) =>
    fetch(root + path, {
      method: body ? "POST" : "GET",
      headers: {
        origin: otherOrigin,
        cookie,
        authorization: "Bearer pp-session",
        "content-type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  const redeem = "federation/finish";
  assert.equal(
    (await send("federation/redeem", { code: "untrusted" })).status,
    404,
  );
  assert.equal((await send(redeem, { code: "invalid" })).status, 401);
  const { issueGrant, revokeMember } =
    await import("./.compiled/apps/api/ads/federation.js");
  const actor = {
    issuer: "https://identity.example.invalid",
    user: "alice",
    tenant: "a",
    role: "author",
  };
  await transaction((c) =>
    c.execute(
      "insert into pp_member (principal_id,issuer,subject_id,tenant_id,actor_role) values ('actor',:issuer,'alice','a','author')",
      { issuer: actor.issuer },
    ),
  );
  for (const bad of [
    { user: "bob" },
    { tenant: "b" },
    { role: "reviewer" },
    { issuer: "other" },
  ])
    await assert.rejects(issueGrant({ ...actor, ...bad }));
  const grant = await issueGrant(actor);
  assert.equal(
    (await send("federation/session", undefined, "ppSession0=bogus")).status,
    401,
  );
  assert.equal((await send(redeem, { code: grant })).status, 401);
  verifiedGrant = grant;
  assert.equal(
    (await send(redeem, {}, "", "http://example.invalid")).status,
    403,
  );
  const pair = await Promise.all([send(redeem, {}), send(redeem, {})]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [204, 401]);
  const cookie = pair
    .find((r) => r.ok)
    .headers.get("set-cookie")
    .split(";")[0];
  const a = await createHouse({ ...fields, name: "A" }, "actor", "a");
  const b = await createHouse({ ...fields, name: "B" }, "actor", "b");
  assert.deepEqual(
    await (await send("campaigns?tenant=b", undefined, cookie)).json(),
    [a],
  );
  for (const path of ["", "/history", "/spot"])
    assert.equal(
      (await send("campaigns/" + b.id + path, undefined, cookie)).status,
      404,
    );
  for (let i = 0; i < 5; i++) {
    await createHouse({ ...fields, name: "A" + i }, "actor", "a");
    await updateHouse(
      a.id,
      i + 1,
      (h) => ({ ...h, version: i + 2 }),
      undefined,
      "a",
    );
  }
  const plans = [];
  const executeSql = db.Connection.prototype.execute;
  let databaseMs = 0;
  const execute = t.mock.method(
    db.Connection.prototype,
    "execute",
    async function (...args) {
      const start = performance.now();
      try {
        return await executeSql.apply(this, args);
      } finally {
        databaseMs += performance.now() - start;
      }
    },
  );
  for (const view of ["campaigns", "campaigns/" + a.id + "/history"]) {
    for (const count of [1, 5]) {
      execute.mock.resetCalls();
      databaseMs = 0;
      const start = performance.now();
      const result = await send(view + "?limit=" + count, undefined, cookie);
      assert.equal(result.headers.get("cache-control"), "no-store");
      const bytes = await result.text();
      assert.equal(JSON.parse(bytes).length, count);
      assert.equal(execute.mock.callCount(), 2);
      t.diagnostic(
        [
          view === "campaigns" ? "list" : "history",
          count,
          "rows",
          execute.mock.callCount(),
          "queries",
          (performance.now() - start).toFixed(2),
          "ms HTTP",
          databaseMs.toFixed(2),
          "ms SQL",
          Buffer.byteLength(bytes),
          "bytes",
        ].join(" "),
      );
    }
    plans.push(execute.mock.calls[1].arguments);
  }
  execute.mock.restore();

  const get = db.getConnection.bind(db);
  const acquire = [];
  const leased = t.mock.method(db, "getConnection", async (...args) => {
    const start = performance.now();
    const connection = await get(...args);
    acquire.push(performance.now() - start);
    return connection;
  });
  const began = performance.now();
  await Promise.all(
    Array.from({ length: 12 }, async (_, index) => {
      const path = index % 2 ? "campaigns" : "campaigns/" + a.id + "/history";
      const response = await send(path + "?limit=5", undefined, cookie);
      assert.equal(response.status, 200);
      assert.equal((await response.json()).length, 5);
    }),
  );
  leased.mock.restore();
  assert.equal(acquire.length, 24);
  acquire.sort((a, b) => a - b);
  t.diagnostic(
    `12 requests in ${(performance.now() - began).toFixed(2)} ms, 24 pool acquisitions p50=${acquire[11].toFixed(2)} p95=${acquire[22].toFixed(2)} max=${acquire[23].toFixed(2)} ms`,
  );
  for (const path of ["campaigns", "campaigns/" + a.id + "/history"]) {
    let baseline;
    for (const accept of ["identity", "gzip"]) {
      const start = performance.now();
      const response = await fetch(root + path + "?limit=5", {
        headers: {
          cookie,
          authorization: "Bearer pp-session",
          "accept-encoding": accept,
        },
      });
      assert.equal(response.status, 200);
      const payload = await response.text();
      baseline ??= payload;
      assert.equal(payload, baseline);
      const encoding = response.headers.get("content-encoding") ?? "identity";
      const bytes = response.headers.get("content-length");
      if (encoding === "identity")
        assert.equal(Number(bytes), Buffer.byteLength(payload));
      t.diagnostic(
        `${path === "campaigns" ? "list" : "history"} accept=${accept} encoding=${encoding} bytes=${bytes} latency=${(performance.now() - start).toFixed(2)} ms`,
      );
    }
  }
  for (const [query, binds] of plans) {
    await transaction(async (c) => {
      await c.execute("delete from plan_table");
      await c.execute("explain plan for " + query, binds);
      const plan = await c.execute(
        "select operation,options,object_name from plan_table where object_name is not null",
      );
      t.diagnostic(
        (binds.id ? "history" : "list") +
          " plan " +
          plan.rows.map((r) => r.join(" ")).join(", "),
      );
    });
  }
  assert.equal(
    (await send("campaigns?limit=51", undefined, cookie)).status,
    400,
  );
  assert.equal((await send("federation/logout", {}, cookie)).status, 204);
  assert.equal((await send("campaigns", undefined, cookie)).status, 401);
  verifiedGrant = await issueGrant(actor);
  const next = await send(redeem, {});
  const sid = next.headers.get("set-cookie").split(";")[0];
  verifiedGrant = await issueGrant(actor);
  await transaction((c) =>
    c.execute(
      "update pp_member set actor_role='reviewer' where principal_id='actor'",
    ),
  );
  assert.equal((await send("campaigns", undefined, sid)).status, 401);
  await transaction((c) =>
    c.execute(
      "update pp_member set actor_role='author' where principal_id='actor'",
    ),
  );
  assert.equal(
    (await send("campaigns", undefined, sid)).status,
    401,
    "role restoration cannot revive a session",
  );
  assert.equal(
    (await send(redeem, {})).status,
    401,
    "role restoration cannot revive a grant",
  );
  verifiedGrant = await issueGrant(actor);
  const fresh = await send(redeem, {});
  const revoked = fresh.headers.get("set-cookie").split(";")[0];
  assert.equal((await send("campaigns", undefined, revoked)).status, 200);
  verifiedGrant = await issueGrant(actor);
  await revokeMember(actor.issuer, actor.user);
  assert.equal((await send("campaigns", undefined, revoked)).status, 401);
  assert.equal((await send(redeem, {})).status, 401);
  await assert.rejects(issueGrant(actor));
  await transaction((c) =>
    c.execute("update pp_member set enabled=1 where principal_id='actor'"),
  );
  assert.equal((await send("campaigns", undefined, revoked)).status, 401);
  assert.equal((await send(redeem, {})).status, 401);
});
