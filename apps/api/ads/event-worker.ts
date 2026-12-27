import { claimSql } from "./event-order.js";
import { randomUUID } from "node:crypto";
import type db from "oracledb";
import { oracleMillis } from "./clock.js";
import { eventTransaction } from "./db.js";

export interface ClaimedEvent {
  eventId: string;
  tenantId: string;
  campaignId: string;
  eventType: string;
  ownerToken: string;
  attempts: number;
}
export interface WorkerOptions {
  batchSize?: number;
  leaseSeconds?: number;
  maxAttempts?: number;
  beforeReceipt?: (event: ClaimedEvent) => Promise<void>;
  afterReceipt?: (event: ClaimedEvent) => Promise<void>;
}

export function retryDelayMs(attempts: number, random = Math.random) {
  const ceiling = Math.min(60000, 1000 * 2 ** (attempts - 1));
  return Math.floor((ceiling * (1 + random())) / 2);
}

async function history(
  c: db.Connection,
  id: string,
  action: string,
  attempt: number,
) {
  await c.execute(
    `insert into ad_event_history(event_id,action,at_ms,attempt)
 values (:id,:act,${oracleMillis},:attempt)`,
    { id, act: action, attempt },
  );
}

async function take(
  { batchSize = 32, leaseSeconds = 30, maxAttempts = 5 }: WorkerOptions,
  local = false,
) {
  if (
    !Number.isInteger(batchSize) ||
    batchSize < 1 ||
    batchSize > 100 ||
    !Number.isInteger(maxAttempts) ||
    maxAttempts < 1 ||
    maxAttempts > 100 ||
    !Number.isFinite(leaseSeconds) ||
    leaseSeconds < 0.1 ||
    leaseSeconds > 3600
  )
    throw new RangeError("Invalid outbox limits");

  return eventTransaction(
    async (c) => {
      // SKIP LOCKED acquires row locks on fetch. Avoid prefetching work for other workers.
      const { resultSet } = await c.execute<
        [string, string, string, string, number, string, number]
      >(claimSql, [], {
        resultSet: true,
        prefetchRows: 0,
        fetchArraySize: batchSize,
      });
      if (!resultSet) throw Error("Missing outbox cursor");
      const rows = await resultSet
        .getRows(batchSize)
        .finally(() => resultSet.close());
      const projection = [];
      const events: ClaimedEvent[] = [];
      const claims = [];
      const exhausted: { id: string; attempt: number }[] = [];
      for (const [
        eventId,
        tenantId,
        campaignId,
        eventType,
        attempts,
        status,
      ] of rows) {
        // Count even crashes between claiming the job and recording its failure.
        if (attempts >= maxAttempts) {
          exhausted.push({ id: eventId, attempt: attempts });
          continue;
        }
        const act = status === "processing" ? "reclaimed" : "claimed";
        // Local effects never leave this transaction. SKIP LOCKED fences even
        // expired leases until receipt, history and ACK commit together.
        if (local) {
          projection.push({
            id: eventId,
            tenant: tenantId,
            campaign: campaignId,
            kind: eventType,
            act,
            attempt: attempts + 1,
          });
          continue;
        }
        const ownerToken = randomUUID();
        claims.push({
          id: eventId,
          token: ownerToken,
          duration: Math.round(leaseSeconds * 1000),
          act,
          attempt: attempts + 1,
        });
        events.push({
          eventId,
          tenantId,
          campaignId,
          eventType,
          attempts: attempts + 1,
          ownerToken,
        });
      }
      if (projection.length) {
        try {
          await c.executeMany(
            `declare
          stamp number;
        begin
          select ${oracleMillis} into stamp from dual;
          update ad_outbox set status='done',attempts=:attempt,next_ms=stamp,last_error=null,
            owner_token=null,lease_ms=null where event_id=:id and attempts=:attempt-1;
          if sql%rowcount<>1 then raise_application_error(-20063,'Stale event'); end if;
          insert into ad_event_receipt(event_id,tenant_id,campaign_id,event_type,processed_ms)
            select :id,:tenant,:campaign,:kind,stamp from dual
            where not exists (select 1 from ad_event_receipt where event_id=:id);
          insert into ad_event_history(event_id,action,at_ms,attempt) values(:id,:act,stamp,:attempt);
          insert into ad_event_history(event_id,action,at_ms,attempt) values(:id,'done',stamp,:attempt);
        end;`,
            projection,
          );
        } catch (cause) {
          throw new ProjectionError("Batch projection failed", { cause });
        }
      }
      if (exhausted.length)
        await c.executeMany(
          `begin
      update ad_outbox set status='dead',last_error='attempt_limit',
        owner_token=null,lease_ms=null where event_id=:id;
      insert into ad_event_history(event_id,action,at_ms,attempt)
        values(:id,'dead',${oracleMillis},:attempt);
    end;`,
          exhausted,
        );
      if (claims.length)
        await c.executeMany(
          `begin
      update ad_outbox set status='processing',attempts=attempts+1,
        owner_token=:token,lease_ms=${oracleMillis}+:duration where event_id=:id;
      insert into ad_event_history(event_id,action,at_ms,attempt)
        values(:id,:act,${oracleMillis},:attempt);
    end;`,
          claims,
        );
      return {
        events,
        dead: exhausted.length,
        maxAttempts,
        projected: projection.length,
      };
    },
    (result) =>
      result.projected > 0 || result.dead > 0 || result.events.length > 0,
  );
}

export async function claimEvents(options: WorkerOptions = {}) {
  return (await take(options)).events;
}

const owned = `event_id=:id and owner_token=:token and status='processing' and lease_ms>${oracleMillis}`;

// A transaction per effect. Read tenant and campaign exclusively from the locked row.
export function recordReceipt(event: ClaimedEvent) {
  return eventTransaction(async (c) => {
    const binds = { id: event.eventId, token: event.ownerToken };
    const lock = await c.execute(
      `select event_id from ad_outbox where ${owned} for update`,
      binds,
    );
    if (!lock.rows?.length) return false;
    await c.execute(
      `insert into ad_event_receipt(event_id,tenant_id,campaign_id,event_type,processed_ms)
 select event_id,tenant_id,campaign_id,event_type,${oracleMillis} from ad_outbox
 where ${owned} and not exists (select 1 from ad_event_receipt where event_id=:id)`,
      binds,
    );
    return true;
  });
}

async function finish(event: ClaimedEvent, status: "retry" | "done" | "dead") {
  return eventTransaction(async (c) => {
    const result = await c.execute(
      `update ad_outbox set status=:state,owner_token=null,
 lease_ms=null,last_error=case when :state='done' then null else 'delivery_failed' end,
 next_ms=${oracleMillis}+:delay where ${owned}
 and (:state!='done' or exists (select 1 from ad_event_receipt where event_id=:id))`,
      {
        id: event.eventId,
        token: event.ownerToken,
        state: status,
        delay: status === "retry" ? retryDelayMs(event.attempts) : 0,
      },
    );
    if (!result.rowsAffected) return false;
    await history(c, event.eventId, status, event.attempts);
    return true;
  });
}
export function ackEvent(event: ClaimedEvent) {
  return finish(event, "done");
}

class ProjectionError extends Error {}

export async function runEventBatch(options: WorkerOptions = {}) {
  let fallback = false;
  const { events, dead, maxAttempts, projected } = await take(
    options,
    !options.beforeReceipt && !options.afterReceipt,
  ).catch((error) => {
    if (!(error instanceof ProjectionError)) throw error;
    // The failed transaction is closed before reclaiming. Isolate a poison row
    // with individual leases so other rows can still complete.
    fallback = true;
    return take(options);
  });
  const totals = {
    claimed: events.length + projected,
    fallback,
    acked: projected,
    retried: 0,
    dead,
    stale: 0,
  };
  const results = await Promise.allSettled(
    events.map(async (event) => {
      try {
        await options.beforeReceipt?.(event);
        if (!(await recordReceipt(event))) return "stale";
        await options.afterReceipt?.(event);
        return (await ackEvent(event)) ? "acked" : "stale";
      } catch {
        const status = event.attempts >= maxAttempts ? "dead" : "retry";
        if (!(await finish(event, status))) return "stale";
        return status === "dead" ? "dead" : "retried";
      }
    }),
  );
  for (const result of results) {
    if (result.status === "rejected") throw result.reason;
    totals[result.value]++;
  }
  return totals;
}
