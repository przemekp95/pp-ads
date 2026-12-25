import type db from "oracledb";

export function rollupWindow(day: string) {
  const startMs = Date.parse(`${day}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
    !Number.isFinite(startMs) ||
    new Date(startMs).toISOString().slice(0, 10) !== day
  )
    throw Error("Expected UTC date YYYY-MM-DD");
  return { startMs, endMs: startMs + 86400000 };
}

export async function migrateRollups(c: db.Connection) {
  await c.execute(`create table if not exists ad_event_hour(
 tenant_id varchar2(64) not null,hour_ms number(16) not null,
 campaign_id varchar2(36),event_type varchar2(32),
 event_count number not null,confirmed_sessions number not null,
 check ((campaign_id is null and event_type is null) or
 (campaign_id is not null and event_type is not null)),
 unique(tenant_id,hour_ms,campaign_id,event_type))`);
}

// One local batch writer. Serialize replacements, including initially empty ranges.
// The caller commits both DML statements together or rolls them back on failure.
export async function refreshRollups(
  c: db.Connection,
  tenant: string,
  day: string,
) {
  if (!tenant?.trim() || tenant.length > 64) throw Error("Invalid tenant");
  const bounds = { tenant, ...rollupWindow(day) };
  await c.execute("lock table ad_event_hour in exclusive mode nowait");
  await c.execute(
    `delete from ad_event_hour where tenant_id=:tenant and hour_ms>=:startMs and hour_ms<:endMs`,
    bounds,
  );
  return c.execute(
    `insert into ad_event_hour(tenant_id,hour_ms,campaign_id,event_type,event_count,confirmed_sessions)
 select tenant_id,hour_ms,campaign_id,event_type,count(*),count(distinct session_id)
 from (
 select e.tenant_id,floor(e.created_ms/3600000)*3600000 hour_ms,e.campaign_id,e.event_type,h.session_id
 from ad_outbox e left join ad_hold h on e.event_type='AdImpressionConfirmed'
 and h.occurrence=e.occurrence and h.campaign_id=e.campaign_id
 where e.tenant_id=:tenant and e.created_ms>=:startMs and e.created_ms<:endMs
 )
 group by tenant_id,hour_ms,grouping sets ((campaign_id,event_type),())`,
    bounds,
  );
}
