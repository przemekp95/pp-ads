import db from "oracledb";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { isolatedOracle } from "../infra/federation/oracle.mjs";
import {
  migrateHouse,
  migrateDecisions,
  expireReservations,
} from "../dist/apps/api/ads/index.js";
import { transaction } from "../dist/apps/api/ads/db.js";
import {
  claimEvents,
  runEventBatch,
  recordReceipt,
  ackEvent,
} from "../dist/apps/api/ads/event-worker.js";
import {
  readEvents,
  readHistory,
  replayEvent,
} from "../dist/apps/api/ads/event-panel.js";
import { createHttp } from "../dist/apps/api/main.js";
const sql = (q, args = {}) =>
  transaction(async (c) => (await c.execute(q, args)).rows);
const close = await isolatedOracle();
try {
  await migrateHouse();
  await sql(
    "create table ad_outbox(occurrence varchar2(36) primary key,event_type varchar2(32),created_ms number)",
  );
  await sql("insert into house_campaign(id,version) values ('proof',1)");
  await sql(
    `insert into house_revision(campaign_id,version,payload) values ('proof',1,'{"id":"proof","status":"draft","name":"Test","version":1}')`,
  );
  await migrateDecisions();
  await sql("select event_id from ad_outbox");
  await sql(
    "insert into ad_choice(occurrence,fingerprint,outcome,reason) values ('old','test','{}','fixture')",
  );
  await sql(
    "insert into ad_hold(occurrence,campaign_id,version,micros,day_key,created_ms,expires_ms) values ('old','proof',1,20000,'2026-01-01',0,1)",
  );
  await sql("insert into ad_outbox_v0 values ('old','reserved',0)");
  await migrateDecisions();
  await migrateDecisions();
  await expireReservations();
  assert.deepEqual(await sql("select event_type from ad_outbox order by 1"), [
    ["AdReservationExpired"],
    ["AdReserved"],
    ["SettlementRecorded"],
  ]);
  const owners = await Promise.all([
    claimEvents({ batchSize: 1, leaseSeconds: 1 }),
    claimEvents({ batchSize: 2, leaseSeconds: 1 }),
  ]);
  const events = owners.flat();
  assert.equal(new Set(events.map((e) => e.eventId)).size, 3);
  assert.equal(await ackEvent(events[0]), false);
  assert.equal(await recordReceipt(events[0]), true);
  await delay(1100);
  const taken = await claimEvents();
  assert.equal(taken.length, 3);
  assert.equal(await ackEvent(events[0]), false);
  assert.equal(await recordReceipt(events[1]), false);
  await Promise.all(
    taken.map(async (e) => {
      assert.equal(await recordReceipt(e), true);
      assert.equal(await ackEvent(e), true);
    }),
  );
  assert.deepEqual(await sql("select count(*) from ad_event_receipt"), [[3]]);
  const seed = async (id, campaign = "proof") =>
    sql(
      "insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms) select :id,tenant_id,id,'CampaignPaused',1 from house_campaign where id=:campaign",
      { id, campaign },
    );
  await seed("lost");
  const crash = async () => {
    throw Error("synthetic");
  };
  assert.equal((await runEventBatch({ afterReceipt: crash })).retried, 1);
  assert.deepEqual(
    await sql("select status,attempts from ad_outbox where event_id='lost'"),
    [["retry", 1]],
  );
  await delay(1050);
  await seed("manual");
  await sql(
    "update ad_outbox set created_ms=(select next_ms+1 from ad_outbox where event_id='lost') where event_id='manual'",
  );
  assert.equal((await runEventBatch({ batchSize: 1 })).acked, 1);
  assert.deepEqual(
    await sql("select status from ad_outbox where event_id='lost'"),
    [["done"]],
  );
  assert.deepEqual(
    await sql("select count(*) from ad_event_receipt where event_id='lost'"),
    [[1]],
  );
  await sql(
    "insert into house_campaign(id,version,tenant_id) values ('other',1,'tenant-b')",
  );
  await seed("foreign", "other");
  assert.equal(
    (await runEventBatch({ beforeReceipt: crash, maxAttempts: 1 })).dead,
    2,
  );
  const user = { tenant: "pp-solutions", role: "reviewer", id: "reviewer" };
  const foreign = await transaction((c) =>
    readHistory(c, "tenant-b", "foreign", 0),
  );
  assert.equal(foreign.items[0].action, "dead");
  assert.equal(
    (await transaction((c) => readHistory(c, user.tenant, "foreign", 0))).items
      .length,
    0,
  );
  assert.deepEqual(
    (await transaction((c) => readEvents(c, user.tenant, 0, "dead"))).items.map(
      (x) => x.id,
    ),
    ["manual"],
  );
  const body = { reason: "synthetic retry", deadSeq: foreign.items[0].seq };
  await assert.rejects(
    transaction((c) => replayEvent(c, user, "foreign", body)),
    { status: 409 },
  );
  const actor = { ...user, tenant: "tenant-b" };
  const race = await Promise.allSettled(
    [1, 2].map(() =>
      transaction((c) => replayEvent(c, actor, "foreign", body)),
    ),
  );
  assert.equal(race.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(race.find((x) => x.status === "rejected").reason.status, 409);
  process.env.AUTHOR_TOKEN = randomBytes(32).toString("hex");
  process.env.REVIEWER_TOKEN = randomBytes(32).toString("hex");
  process.env.PP_PROFILE = "local";
  process.env.PP_PROOF = "1";
  const app = await createHttp("ads");
  try {
    await app.listen(0, "127.0.0.1");
    const origin = await app.getUrl();
    const session = randomBytes(32).toString("hex");
    await sql(
      "insert into pp_member(principal_id,issuer,subject_id,tenant_id,actor_role) values ('operator-b','test','b','tenant-b','reviewer')",
    );
    await sql(
      "insert into pp_login(digest,principal_id,tenant_id,actor_role,stage,expires) values (:hash,'operator-b','tenant-b','reviewer','session',systimestamp+interval '60' second)",
      { hash: createHash("sha256").update(session).digest("hex") },
    );
    const headers = {
      authorization: "Bearer pp-session",
      origin,
      cookie: "ppSession" + new URL(origin).port + "=" + session,
      "content-type": "application/json",
    };
    const list = () => fetch(origin + "/api/v1/events", { headers });
    const scoped = await list();
    assert.equal(scoped.status, 200);
    assert.deepEqual(
      (await scoped.json()).items.map((e) => e.id),
      ["foreign"],
    );
    const history = await fetch(origin + "/api/v1/events/manual/history", {
      headers,
    });
    assert.deepEqual((await history.json()).items, []);
    const manual = await transaction((c) =>
      readHistory(c, user.tenant, "manual", 0),
    );
    assert.equal(
      (
        await fetch(origin + "/api/v1/events/manual/replay", {
          method: "POST",
          headers,
          body: JSON.stringify({ ...body, deadSeq: manual.items[0].seq }),
        })
      ).status,
      409,
    );
    await sql("update pp_member set enabled=0 where principal_id='operator-b'");
    assert.equal((await list()).status, 401);
    const { eventBrowser } = await import("./event-browser.mjs");
    assert.equal(await eventBrowser(origin), "manual");
    const response = await fetch(origin + "/api/v1/events?offset=0", {
      headers: {
        authorization: "Bearer " + process.env.REVIEWER_TOKEN,
        origin,
      },
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const text = await response.text();
    assert.ok(!text.includes("foreign") && !text.includes("owner_token"));
    console.log(
      "Event page",
      Buffer.byteLength(text),
      response.headers.get("content-encoding") ?? "identity",
    );
  } finally {
    await app.close();
  }
  assert.equal((await runEventBatch()).acked, 2);
  assert.deepEqual(
    await sql(
      "select count(*) from ad_event_history where action='replay' and actor is not null and reason is not null",
    ),
    [[2]],
  );
  assert.deepEqual(await sql("select count(*) from ad_event_receipt"), [[6]]);
  await sql(
    "insert into ad_outbox(event_id,tenant_id,campaign_id,event_type,created_ms) select 'CampaignPaused:proof:'||level,'pp-solutions','proof','CampaignPaused',100+level from dual connect by level<=265",
  );
  // Count driver statements, not internal round trips or commits.
  const calls = [];
  for (const size of [1, 24]) {
    const proto = db.Connection.prototype;
    const methods = ["execute", "executeMany"];
    const originals = methods.map((k) => proto[k]);
    let count = 0;
    try {
      methods.forEach((k, i) => {
        proto[k] = function (...args) {
          count++;
          return originals[i].apply(this, args);
        };
      });
      assert.equal((await runEventBatch({ batchSize: size })).acked, size);
    } finally {
      methods.forEach((k, i) => {
        proto[k] = originals[i];
      });
    }
    calls.push(count);
  }
  console.log("Statements for 1 and 24 events", calls);
  assert.ok(calls[1] <= calls[0] && calls[1] <= 2);
  const start = performance.now();
  const drain = async () => {
    for (let i = 0; i < 24; i++) {
      if (!(await runEventBatch({ batchSize: 12 })).acked) break;
    }
  };
  await Promise.all([drain(), drain()]);
  console.log("240 events ms", Math.round(performance.now() - start));
  assert.deepEqual(
    await sql("select count(*) from ad_outbox where status='done'"),
    [[271]],
  );
  assert.deepEqual(await sql("select count(*) from ad_event_receipt"), [[271]]);
  await seed("good");
  await seed("bad");
  await sql("update ad_outbox set created_ms=2 where event_id='bad'");
  await sql(`create trigger reject_bad before insert on ad_event_receipt
    for each row begin if :new.event_id='bad' then raise_application_error(-20062,'test'); end if; end;`);
  const fallback = await runEventBatch({ maxAttempts: 1 });
  assert.equal(fallback.fallback, true);
  assert.equal(fallback.dead, 1);
  assert.equal(fallback.acked, 1);
  await sql("drop trigger reject_bad");
  assert.deepEqual(
    await sql(
      "select o.event_id,o.status,count(r.event_id) from ad_outbox o left join ad_event_receipt r on r.event_id=o.event_id where o.event_id in ('bad','good') group by o.event_id,o.status order by 1",
    ),
    [
      ["bad", "dead", 0],
      ["good", "done", 1],
    ],
  );
  assert.deepEqual(
    await sql("select count(*) from ad_event_history where action='done'"),
    [[272]],
  );
  const page = await transaction((c) => readEvents(c, user.tenant, 0));
  assert.equal(page.items.length, 20);
  assert.equal(page.more, true);
  console.log("page JSON bytes", Buffer.byteLength(JSON.stringify(page)));
  for (const id of ["limit-a", "limit-b", "normal"]) await seed(id);
  await sql(
    "update ad_outbox set status='retry',attempts=5 where event_id in ('limit-a','limit-b')",
  );
  const mixed = await runEventBatch({ maxAttempts: 5 });
  assert.equal(mixed.dead, 2);
  assert.equal(mixed.acked, 1);
  assert.deepEqual(
    await sql(`select o.event_id,o.status,o.last_error,h.action,h.attempt
    from ad_outbox o join ad_event_history h on h.event_id=o.event_id
    where o.event_id in ('limit-a','limit-b') and o.owner_token is null and o.lease_ms is null
    order by o.event_id`),
    ["limit-a", "limit-b"].map((id) => [
      id,
      "dead",
      "attempt_limit",
      "dead",
      5,
    ]),
  );
  await sql(
    "explain plan for select event_id,status,attempts,created_ms,event_type,campaign_id from ad_outbox where tenant_id='pp-solutions' order by created_ms desc,event_id desc offset 0 rows fetch next 21 rows only",
  );
  console.log(
    "plan",
    await sql(
      "select operation,options,object_name from plan_table where object_name is not null",
    ),
  );
  console.log(
    "Migration, expiry, ownership, lost ACK, retry, DLQ, tenant isolation, concurrent replay and Chromium passed",
  );
} finally {
  await close();
}
