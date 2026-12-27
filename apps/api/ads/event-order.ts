import { oracleMillis } from "./clock.js";

// Completed/dead events have only null index keys. Keep the due predicate
// separate: a manually adjusted created_ms orders work but never delays it.
const time =
  "case when status='processing' then lease_ms when status in ('pending','retry') then case when next_ms=0 then created_ms else next_ms end end";
const order = [
  time,
  ...["created_ms", "event_id"].map(
    (column) =>
      `case when status in ('pending','retry','processing') then ${column} end`,
  ),
].join(", ");
// Unlike the worker queue, monitoring must retain dead events.
export const openStatus = "case when status<>'done' then status end";
export const openIndex = `create index if not exists ad_event_open on ad_outbox(${openStatus}) initrans 16`;
export const readyIndex = `create index if not exists ad_event_ready on ad_outbox(${order}) initrans 16`;
export const claimSql = `select /*+ index_asc(o ad_event_ready) */ event_id,tenant_id,campaign_id,event_type,attempts,status,next_ms
 from ad_outbox o where ${time} is not null and
 ((status in ('pending','retry') and next_ms<=${oracleMillis})
 or (status='processing' and lease_ms<=${oracleMillis}))
 order by ${order} for update skip locked`;
