import { readyIndex } from "./event-order.js";
import { protectEvents } from "./event-integrity.js";
import type db from "oracledb";
import { missingObjects } from "./bootstrap.js";
import { observeEventBatch } from "./event-monitor.js";
import { runEventBatch } from "./event-worker.js";

// Upgrade with all legacy writers stopped. Retain the old table for recovery.
export async function migrateEvents(c: db.Connection) {
  const columns = await c.execute(
    "select 1 from user_tab_columns where table_name='AD_OUTBOX' and column_name='EVENT_ID'",
  );
  const legacy = await c.execute(
    "select 1 from user_tables where table_name='AD_OUTBOX'",
  );
  if (legacy.rows?.length && !columns.rows?.length)
    await c.execute("alter table ad_outbox rename to ad_outbox_v0");
  const create = await missingObjects(c);
  await create(`create table if not exists ad_outbox(
 event_id varchar2(160) primary key,tenant_id varchar2(64) not null,
 campaign_id varchar2(36) not null references house_campaign(id),
 occurrence varchar2(36) references ad_hold(occurrence),
 event_type varchar2(32) not null, created_ms number(16) not null,
 status varchar2(12) default 'pending' not null check(status in ('pending','processing','retry','done','dead')),
 attempts number default 0 not null check(attempts>=0),
 next_ms number(16) default 0 not null,owner_token varchar2(36),lease_ms number(16),last_error varchar2(100),
 check((status='processing' and owner_token is not null and lease_ms is not null) or
 (status<>'processing' and owner_token is null and lease_ms is null)))`);
  await create(
    "create index if not exists ad_event_due on ad_outbox(status,next_ms,lease_ms)",
  );
  await create(readyIndex);
  await create(
    "create index if not exists ad_event_page on ad_outbox(tenant_id,created_ms,event_id)",
  );
  await create(
    "create index if not exists ad_event_status_page on ad_outbox(tenant_id,status,created_ms,event_id)",
  );
  await create(
    "create index if not exists ad_event_hold on ad_outbox(occurrence)",
  );
  await create(`create table if not exists ad_event_history(
 seq number generated always as identity primary key,event_id varchar2(160) not null references ad_outbox(event_id),
 action varchar2(32) not null,at_ms number(16) not null,attempt number not null,
 actor varchar2(128),reason varchar2(500))`);
  await create(
    "create index if not exists ad_event_steps on ad_event_history(event_id,seq)",
  );
  await create(`create table if not exists ad_event_receipt(
 event_id varchar2(160) primary key references ad_outbox(event_id),tenant_id varchar2(64) not null,
 campaign_id varchar2(36) not null,event_type varchar2(32) not null,processed_ms number(16) not null)`);
  if (
    (
      await c.execute(
        "select 1 from user_tables where table_name='AD_OUTBOX_V0'",
      )
    ).rows?.length
  ) {
    await c.execute(`insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
 select 'AdReserved:'||o.occurrence,h.tenant_id,h.id,o.occurrence,'AdReserved',o.created_ms
 from ad_outbox_v0 o join ad_hold a on a.occurrence=o.occurrence join house_campaign h on h.id=a.campaign_id
 where o.event_type='reserved' and not exists(select 1 from ad_outbox e where e.event_id='AdReserved:'||o.occurrence)`);
    if (
      (
        await c.execute(`select 1 from ad_outbox_v0 o where o.event_type<>'reserved' or not exists
    (select 1 from ad_outbox e where e.event_id='AdReserved:'||o.occurrence) fetch first 1 row only`)
      ).rows?.length
    )
      throw Error("Incomplete legacy outbox migration");
  }
  await protectEvents(c);
}

export function startEvents() {
  let stopping = false;
  let idleDelay = 10;
  let timer: NodeJS.Timeout;
  let pending: Promise<void>;
  const tick = () => {
    pending = observeEventBatch(() => runEventBatch({ batchSize: 96 }))
      .then((result) => {
        // A peer may hold the ready rows. Back off only across consecutive empty polls.
        if (result.claimed || result.dead) {
          idleDelay = 10;
          return 10;
        }
        const delay = idleDelay;
        idleDelay = Math.min(500, delay * 2);
        return delay;
      })
      .catch(() => {
        console.error("Outbox batch failed");
        return 1000;
      })
      .then((delay) => {
        if (!stopping) timer = setTimeout(tick, delay).unref();
      });
  };
  tick();
  return async () => {
    stopping = true;
    clearTimeout(timer);
    await pending;
  };
}
