import { traceDelivery } from "../../../packages/contracts/telemetry.js";
import db from "oracledb";
import { hubEnabled, hubPolicy } from "./hub.js";
import {
  retryDeadline,
  decideDelivery,
  replayDelivery,
  hourly,
  nightly,
} from "./delivery.js";
type Key = { source: "A" | "B"; eventId: string };
type Feed = { source: "A" | "B"; feed: string };
type Send = (event: Key & { resource: string; version: number }) => Promise<{
  result: Parameters<typeof decideDelivery>[1];
  retryAfter?: string;
}>;

// The caller supplies an exclusive, clean connection for one operation.
async function transaction<T>(c: db.Connection, run: () => Promise<T>) {
  try {
    const result = await run();
    await c.commit();
    return result;
  } catch (error) {
    await c.rollback();
    throw error;
  }
}
const whereKey = "source_id=:source and event_id=:eventId";
async function lock(c: db.Connection, key: Key) {
  const event = (
    await c.execute<[string, number]>(
      `select resource_id,resource_version from hook_outbox where ${whereKey} for update wait 2`,
      key,
    )
  ).rows?.[0];
  if (!event) throw new Error("unknown outbox event");
  const prior = (
    await c.execute<[string, number, number | null]>(
      `select delivery_state,attempts,next_ms from hook_delivery where ${whereKey}`,
      key,
    )
  ).rows?.[0];
  return { resource: event[0], version: event[1], prior };
}

export function processDelivery(
  c: db.Connection,
  key: Key,
  send: Send,
  time: number | (() => number) = Date.now,
  traceParent?: string,
) {
  return transaction(c, async () => {
    const java = await hubEnabled();
    const { resource, version, prior } = await lock(c, key);
    const clock = typeof time === "function" ? time : () => time;
    if (
      prior &&
      (prior[0] !== "retry" || prior[2] === null || prior[2] > clock())
    )
      return null;
    const attempt = (prior?.[1] ?? 0) + 1;
    const { result, retryAfter } = await traceDelivery(
      traceParent,
      attempt,
      () => send({ ...key, resource, version }),
    );
    const now = clock(),
      sample = Math.random();
    const local = decideDelivery(
      attempt,
      result,
      now,
      retryAfter,
      () => sample,
    );
    // The provider may already have applied this ID. Losing the response
    // would reset the retry budget or resend a successful delivery.
    let decision = local;
    if (java) {
      try {
        decision = await hubPolicy(
          "delivery",
          key.source,
          {
            attempt,
            result: String(result),
            now,
            deadline: retryDeadline(now, retryAfter),
            sample,
          },
          local,
        );
      } catch {
        console.warn(
          JSON.stringify({
            kind: "delivery_policy_fallback",
            service: "stream",
            reason: "hub_policy_failed_after_send",
            source: key.source,
            attempt,
            result,
            state: local.state,
          }),
        );
      }
    }
    const sql = prior
      ? `update hook_delivery set delivery_state=:state,attempts=:attempt,next_ms=:nextAt where ${whereKey}`
      : "insert into hook_delivery(source_id,event_id,delivery_state,attempts,next_ms) values(:source,:eventId,:state,:attempt,:nextAt)";
    await c.execute(sql, { ...key, attempt, ...decision });
    return { ...decision, attempt };
  });
}

export function replayStored(
  c: db.Connection,
  key: Key,
  actor: string,
  reason: string,
  now = Date.now(),
) {
  return transaction(c, async () => {
    const java = await hubEnabled();
    const { prior } = await lock(c, key);
    if (!prior) throw new Error("no prior attempt");
    const local = replayDelivery(
      { ...key, state: prior[0], attempt: prior[1] },
      actor,
      reason,
      now,
    );
    const row = java
      ? await hubPolicy(
          "replay",
          key.source,
          {
            eventId: key.eventId,
            state: prior[0],
            attempt: prior[1],
            actor,
            reason,
            now,
          },
          local,
        )
      : local;
    await c.execute(
      "insert into hook_replay(source_id,event_id,actor,reason,at_ms,prior_attempts) values(:source,:eventId,:actor,:reason,:at,:priorAttempts)",
      row.audit,
    );
    await c.execute(
      `update hook_delivery set delivery_state='retry',attempts=0,next_ms=:now where ${whereKey}`,
      { ...key, now },
    );
    return row.audit;
  });
}

async function report(
  c: db.Connection,
  feed: Feed,
  kind: "hourly" | "nightly",
  body: object,
  now: number,
) {
  await c.execute(
    "insert into hook_comparison(source_id,feed_id,report_kind,at_ms,report_body) values(:source,:feed,:kind,:now,:payload)",
    {
      ...feed,
      kind,
      now,
      payload: { type: db.CLOB, val: JSON.stringify(body) },
    },
  );
}

export function saveHourly(
  c: db.Connection,
  feed: Feed,
  cursor: number,
  through: number,
  changes: Parameters<typeof hourly>[2],
  actual: ReadonlyMap<string, number>,
  now = Date.now(),
) {
  return transaction(c, async () => {
    const diff = hourly(cursor, through, changes, actual);
    if (cursor === 0) {
      await c.execute(
        "merge into hook_checkpoint t using (select :source src,:feed fid from dual) s on (t.source_id=s.src and t.feed_id=s.fid) when not matched then insert(source_id,feed_id,seq_no) values(s.src,s.fid,0)",
        feed,
      );
    }
    const updated = await c.execute(
      "update hook_checkpoint set seq_no=:nextSeq where source_id=:source and feed_id=:feed and seq_no=:expectedSeq",
      { ...feed, expectedSeq: cursor, nextSeq: diff.cursor },
    );
    if (updated.rowsAffected !== 1) throw new Error("stale cursor");
    await report(c, feed, "hourly", { from: cursor, through, ...diff }, now);
    return diff;
  });
}

export function saveNightly(
  c: db.Connection,
  feed: Feed,
  expected: ReadonlyMap<string, number>,
  actual: ReadonlyMap<string, number>,
  now = Date.now(),
) {
  return transaction(c, async () => {
    const diff = nightly(expected, actual);
    await report(c, feed, "nightly", diff, now);
    return diff;
  });
}
