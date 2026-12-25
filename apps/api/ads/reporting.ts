import { reportDuration } from "./metrics.js";
import type db from "oracledb";
import { transaction } from "./db.js";

const seedSql = `insert into ad_report_signal(campaign_id,revision) values(p_campaign,1);
 insert into ad_report(campaign_id) values(p_campaign);`;

// Caller owns the transaction, including expiry batches and triggers.
export const dirtySql = `begin
 update ad_report_signal set revision=revision+1 where campaign_id=p_campaign;
 if sql%rowcount=0 then
   begin
    ${seedSql}
   exception when dup_val_on_index then
    update ad_report_signal set revision=revision+1 where campaign_id=p_campaign;
   end;
 end if;
end;`;

export async function markReportDirty(c: db.Connection, campaign: string) {
  await c.execute(`declare p_campaign varchar2(36):=:campaign; ${dirtySql}`, {
    campaign,
  });
}

export async function migrateReporting(c: db.Connection) {
  await c.execute(`create table if not exists ad_report_signal(
 campaign_id varchar2(36) primary key, revision number not null)`);
  await c.execute(`create table if not exists ad_report(
 campaign_id varchar2(36) primary key, revision number default 0 not null,
 generated_at timestamp, holds number, finalized number, settlements number,
 matched number, spent_count number, debit number, expected number, mismatches number)`);
  await c.execute(`declare p_campaign varchar2(36);
 begin
 for item in (select campaign_id from ad_hold minus select campaign_id from ad_report_signal) loop
   p_campaign:=item.campaign_id;
   begin
    insert into ad_report_signal(campaign_id,revision) values(p_campaign,1);
    update ad_report set revision=0,generated_at=null where campaign_id=p_campaign;
   exception when dup_val_on_index then null;
   end;
 end loop;
 for item in (select campaign_id from ad_report_signal minus select campaign_id from ad_report) loop
   begin
    insert into ad_report(campaign_id) values(item.campaign_id);
   exception when dup_val_on_index then null;
   end;
 end loop;
 end;`);
}

export async function refreshReports() {
  await transaction(async (c) => {
    // Publish the transactional projection at the same SCN as the revision.
    // Missing balance rows must remain pending/stale until startup rebuilds them.
    await c.execute(`declare
   cursor jobs is
     select r.campaign_id from ad_report r join ad_report_signal q on q.campaign_id=r.campaign_id
     where q.revision>r.revision and exists (select 1 from ad_balance b where b.campaign_id=r.campaign_id)
     order by r.generated_at nulls first,r.campaign_id
     for update of r.revision skip locked;
   ids sys.odcivarchar2list;
 begin
   open jobs;
   fetch jobs bulk collect into ids limit 16;
   close jobs;
   if ids.count=0 then return; end if;
   merge into ad_report r using (
     select q.campaign_id,q.revision,b.hold_count,b.final_count,b.settlement_count,b.matched_count,
       b.spent_count,b.debit_micros,b.spent_micros,b.mismatches
     from table(ids) j join ad_report_signal q on q.campaign_id=j.column_value
     join ad_balance b on b.campaign_id=q.campaign_id
   ) t on (r.campaign_id=t.campaign_id)
   when matched then update set r.revision=t.revision,r.generated_at=sys_extract_utc(systimestamp),
     r.holds=t.hold_count,r.finalized=t.final_count,r.settlements=t.settlement_count,r.matched=t.matched_count,
     r.spent_count=t.spent_count,r.debit=t.debit_micros,r.expected=t.spent_micros,r.mismatches=t.mismatches;
 end;`);
  });
}

export async function readReport(c: db.Connection, campaign: string) {
  const row = (
    await c.execute<
      [
        string,
        string,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
        number,
      ]
    >(
      `select case when r.revision=q.revision then 'fresh' else 'stale' end,
 to_char(r.generated_at,'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'),r.holds,r.finalized,r.settlements,
 r.matched,r.spent_count,r.debit,r.expected,r.mismatches
 from ad_report r join ad_report_signal q on r.campaign_id=q.campaign_id
 where r.campaign_id=:campaign and r.generated_at is not null
 union all
 -- No worker signal exists until the first hold. Check emptiness at the same SCN.
 select 'fresh',to_char(sys_extract_utc(systimestamp),'YYYY-MM-DD"T"HH24:MI:SS.FF3"Z"'),0,0,0,0,0,0,0,0
 from house_campaign h where h.id=:campaign
 and not exists (select 1 from ad_report_signal s where s.campaign_id=h.id)
 and not exists (select 1 from ad_hold a where a.campaign_id=h.id)`,
      { campaign },
    )
  ).rows?.[0];
  const [
    freshness,
    generatedAt,
    holds,
    finalized,
    settlements,
    matched,
    count,
    spentMicros,
    expectedMicros,
    mismatches,
  ] = row ?? ["pending", null, null, null, null, null, null, null, null, null];
  return {
    campaign,
    freshness,
    generatedAt,
    holds,
    finalized,
    settlements,
    matched,
    count,
    spentMicros,
    expectedMicros,
    mismatches,
    reconciled: freshness === "fresh" && mismatches === 0,
  };
}

// Keep the normal two-second cadence for fast batches. In local load tests
// target a 10% duty cycle per replica, with a bounded delay before retrying.
export function reportPause(elapsed: number, adaptive: boolean) {
  return Math.max(
    0,
    2000 - elapsed,
    adaptive ? Math.min(30000, elapsed * 9) : 0,
  );
}

export function startReporting(
  run = refreshReports,
  adaptive = process.env.PP_PROFILE === "local" &&
    process.env.PP_REPORT_BACKOFF === "1",
) {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  let pending: Promise<void>;
  const tick = () => {
    const start = performance.now();
    pending = reportDuration
      .measure(run)
      .catch(() => console.error("Report refresh failed; retrying next batch"))
      .finally(() => {
        if (!stopped)
          timer = setTimeout(
            tick,
            reportPause(performance.now() - start, adaptive),
          ).unref();
      });
  };
  tick();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await pending;
  };
}

export { migrateRollups, refreshRollups, rollupWindow } from "./rollups.js";
