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
    // Lock snapshots only. Read revision and accounting data in the SAME statement.
    await c.execute(`declare
   processed pls_integer:=0;
 begin
   for job in (
     select r.campaign_id from ad_report r join ad_report_signal q on q.campaign_id=r.campaign_id
     where q.revision>r.revision order by r.generated_at nulls first,r.campaign_id
     for update of r.revision skip locked
   ) loop
     update ad_report r set
       (revision,generated_at,holds,finalized,settlements,matched,spent_count,debit,expected,mismatches)=(
       select q.revision,sys_extract_utc(systimestamp),totals.* from ad_report_signal q cross join (
         select count(*),
         count(case when state<>'held' then 1 end),count(result_state),
         count(case when correct=1 and state<>'held' then 1 end),
         count(case when state='spent' then 1 end),nvl(sum(debit_micros),0),
         nvl(sum(case when state='spent' then micros end),0),count(*)-nvl(sum(correct),0)
       from (
         select h.state,h.micros,s.result_state,s.debit_micros,
           case when (h.state='held' and s.occurrence is null)
           or (h.state=s.result_state and s.debit_micros=case when h.state='spent' then h.micros else 0 end)
           then 1 else 0 end correct
         from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence
         where h.campaign_id=job.campaign_id
       )
       ) totals where q.campaign_id=job.campaign_id
     ) where r.campaign_id=job.campaign_id;
     processed:=processed+1;
     exit when processed=16;
   end loop;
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

export function startReporting() {
  let pending: Promise<void> | undefined;
  const tick = () => {
    pending ??= refreshReports()
      .catch(() => console.error("Report refresh failed; retrying next batch"))
      .finally(() => {
        pending = undefined;
      });
  };
  const timer = setInterval(tick, 2000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
