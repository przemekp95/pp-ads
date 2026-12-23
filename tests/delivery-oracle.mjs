import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import db from "oracledb";
import { localOracle } from "../packages/contracts/local-oracle.js";
import {
  processDelivery,
  replayStored,
  saveHourly,
  saveNightly,
} from "../apps/api/media/delivery-store.js";

const connectString = localOracle(process.env.PP_DB_CONNECT);
assert.equal(connectString, "127.0.0.1:1521/FREEPDB1");
const connect = () =>
  db.getConnection({
    user: "PP_STREAM",
    password: process.env.STREAM_PASS,
    connectString,
  });
const eventId = randomUUID();
const key = { source: "A", eventId };
const other = { source: "B", eventId };
let c = await connect();
try {
  for (const k of [key, other]) {
    await c.execute(
      "insert into hook_inbox(source_id,event_id,resource_id,resource_version,body_hash,outcome) values(:source,:eventId,:eventId,1,'synthetic','applied')",
      k,
    );
    await c.execute(
      "insert into hook_outbox(source_id,event_id,resource_id,resource_version) values(:source,:eventId,:eventId,1)",
      k,
    );
  }
  await c.commit();
  let now = 1000;
  const effects = new Set();
  const parent =
    "00-" + randomUUID().replaceAll("-", "") + "-0123456789abcdef-01";
  const receiver = async (event) => {
    assert.deepEqual(event, { ...key, resource: eventId, version: 1 });
    effects.add(event.eventId);
    return { result: "timeout", retryAfter: "2" };
  };
  await assert.rejects(
    processDelivery(
      c,
      key,
      async (event) => {
        await receiver(event);
        throw new Error("interrupted");
      },
      now,
    ),
    /interrupted/,
  );
  const first = await processDelivery(
    c,
    key,
    async (event) => {
      now += 5000;
      return receiver(event);
    },
    () => now,
    parent,
  );
  assert.equal(first.attempt, 1);
  assert.ok(first.nextAt > 8000);
  assert.equal(await processDelivery(c, key, assert.fail, 3000), null);
  await c.close();
  c = await connect();
  now = first.nextAt;
  for (let attempt = 2; attempt <= 8; attempt++) {
    const step = await processDelivery(
      c,
      key,
      async () => ({ result: 503 }),
      now,
      parent,
    );
    assert.equal(step.attempt, attempt);
    assert.equal(step.state, attempt === 8 ? "dlq" : "retry");
    now = step.nextAt ?? now;
  }
  assert.equal(
    (await processDelivery(c, other, async () => ({ result: "schema" }), now))
      .state,
    "quarantine",
  );
  assert.equal(await processDelivery(c, key, assert.fail, now), null);
  await assert.rejects(replayStored(c, other, "op", "wrong source", now));
  await assert.rejects(replayStored(c, key, "", "fixed", now));
  await replayStored(c, key, "op", "fixed", now);
  await assert.rejects(replayStored(c, key, "op", "fixed", now));
  await c.close();
  c = await connect();
  assert.deepEqual(
    (
      await c.execute(
        "select actor,reason,prior_attempts from hook_replay where source_id=:source and event_id=:eventId",
        key,
      )
    ).rows,
    [["op", "fixed", 8]],
  );
  const concurrent = await connect();
  const finish = async (event) => {
    await receiver(event);
    return { result: 200 };
  };
  let success;
  try {
    const outcomes = await Promise.all([
      processDelivery(c, key, finish, now),
      processDelivery(concurrent, key, finish, now),
    ]);
    assert.equal(outcomes.filter(Boolean).length, 1);
    success = outcomes.find(Boolean);
  } finally {
    await concurrent.close();
  }
  assert.equal(success.attempt, 1);
  assert.equal(success.state, "sent");
  assert.equal(effects.size, 1);
  assert.equal(await processDelivery(c, key, assert.fail, now), null);
  const feed = { source: "A", feed: eventId };
  const delta = [{ seq: 1, resource: eventId, version: 1 }];
  const snapshot = new Map([[eventId, 1]]);
  assert.equal(
    (await saveHourly(c, feed, 0, 1, delta, new Map(), now)).cursor,
    0,
  );
  assert.equal(
    (await saveHourly(c, feed, 0, 1, delta, snapshot, now)).cursor,
    1,
  );
  await c.close();
  c = await connect();
  await assert.rejects(saveHourly(c, feed, 0, 1, delta, snapshot, now));
  await saveNightly(c, feed, snapshot, new Map(), now);
  assert.deepEqual(
    (
      await c.execute(
        "select report_kind,count(*) from hook_comparison where source_id=:source and feed_id=:feed group by report_kind order by 1",
        feed,
      )
    ).rows,
    [
      ["hourly", 2],
      ["nightly", 1],
    ],
  );
  console.log(
    "SIMULATOR Oracle delivery reconnect, DLQ, quarantine, replay, cursor, reports OK",
    eventId,
  );
} finally {
  await c.close();
}
