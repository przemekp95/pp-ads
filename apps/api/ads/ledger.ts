import { missingObjects } from "./bootstrap.js";
import { oracleMillis } from "./clock.js";
import { NotFoundException } from "@nestjs/common";
import db from "oracledb";
import { finalizeHold, type FinalState } from "./reservations.js";

export async function migrateLedger(c: db.Connection) {
  const create = await missingObjects(c);
  await create(`create table if not exists ad_settlement (
 occurrence varchar2(36) primary key references ad_hold(occurrence),
 result_state varchar2(10) not null check(result_state in ('spent','released')),
 debit_micros number(15) not null check(debit_micros>=0),
 recorded_ms number(16) not null)`);
  await create(
    "create index if not exists ad_hold_due on ad_hold(case when state='held' then expires_ms end)",
  );
}

export async function recordSettlement(
  c: db.Connection,
  campaign: string,
  occ: string,
  target: FinalState,
) {
  // Keep the lock, clock sample and hold read in order on Oracle.
  const result = await c.execute<{
    stamp: number;
    state: "held" | FinalState | null;
    expires: number;
    applied: number;
  }>(
    `declare
      head_version number;
      previous_state ad_hold.state%type;
      deadline ad_hold.expires_ms%type;
      amount ad_hold.micros%type;
      now_ms number;
    begin
      :applied:=0;
      begin
        select version into head_version from house_campaign where id=:campaign for update wait 2;
        select ${oracleMillis} into now_ms from dual;
        select state,expires_ms,micros into previous_state,deadline,amount from ad_hold
          where occurrence=:occ and campaign_id=:campaign;
      exception when no_data_found then
        :state:=null;
        return;
      end;
      :state:=previous_state;
      :stamp:=now_ms;
      :expires:=deadline;
      if previous_state='held' and deadline>now_ms then
        update ad_hold set state=:target where occurrence=:occ;
        insert into ad_settlement(occurrence,result_state,debit_micros,recorded_ms)
          values (:occ,:target,case when :target='spent' then amount else 0 end,now_ms);
        insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
        select 'SettlementRecorded:'||:occ,tenant_id,id,:occ,'SettlementRecorded',now_ms from house_campaign where id=:campaign;
        if :target='spent' then
          insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
          select 'AdImpressionConfirmed:'||:occ,tenant_id,id,:occ,'AdImpressionConfirmed',now_ms from house_campaign where id=:campaign;
          insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
          select 'CampaignBudgetExhausted:'||h.id||':'||h.version,h.tenant_id,h.id,:occ,'CampaignBudgetExhausted',now_ms
          from house_campaign h join house_revision r on r.campaign_id=h.id and r.version=h.version
          join ad_balance b on b.campaign_id=h.id
          where h.id=:campaign and b.spent_micros+10*json_value(r.payload,'$.cpm' returning number)>json_value(r.payload,'$.budget' returning number)
          and not exists(select 1 from ad_outbox where event_id='CampaignBudgetExhausted:'||h.id||':'||h.version);
        end if;
        :applied:=1;
      end if;
    end;`,
    {
      campaign,
      occ,
      target,
      applied: { dir: db.BIND_OUT, type: db.NUMBER },
      stamp: { dir: db.BIND_OUT, type: db.NUMBER },
      state: { dir: db.BIND_OUT, type: db.STRING, maxSize: 16 },
      expires: { dir: db.BIND_OUT, type: db.NUMBER },
    },
  );
  const hold = result.outBinds;
  if (!hold?.state) throw new NotFoundException();
  // Check Oracle's transition against the domain rule before the caller commits.
  const duplicate =
    finalizeHold(hold.state, target, hold.expires, hold.stamp) === "duplicate";
  if (hold.applied !== (duplicate ? 0 : 1))
    throw Error("Unexpected settlement transition");
  return duplicate;
}
export async function receipt(
  c: db.Connection,
  campaign: string,
  occ: string,
  duplicate = false,
) {
  // Oracle statement consistency keeps the occurrence and totals at one SCN.
  const summary = (
    await c.execute<[number, number, number, number, string]>(
      `select b.spent_count,b.debit_micros,
 (select nvl(sum(a.micros),0) from ad_hold a where a.campaign_id=:campaign
  and a.state='held' and a.expires_ms>(select ${oracleMillis} from dual)),
 b.mismatches,
 case when h.state='held' and h.expires_ms<=(select ${oracleMillis} from dual)
 then 'expired' else h.state end
 from ad_hold h join ad_balance b on b.campaign_id=h.campaign_id
 where h.occurrence=:occ and h.campaign_id=:campaign`,
      { campaign, occ },
    )
  ).rows?.[0];
  if (!summary) throw new NotFoundException();
  const [count, spentMicros, reservedMicros, mismatches, state] = summary;

  return {
    state,
    duplicate,
    campaign,
    count,
    spentMicros,
    reservedMicros,
    reconciled: mismatches === 0,
  };
}
