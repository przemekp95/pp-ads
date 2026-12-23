import { missingObjects } from "./bootstrap.js";
import { lockedTime, oracleMillis } from "./clock.js";
import { NotFoundException } from "@nestjs/common";
import type db from "oracledb";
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
  const stamp = await lockedTime(c, campaign, 2);
  const hold = (
    await c.execute<["held" | FinalState, number]>(
      "select state,expires_ms from ad_hold where occurrence=:occ and campaign_id=:campaign",
      { occ, campaign },
    )
  ).rows?.[0];
  if (!hold) throw new NotFoundException();

  const duplicate =
    finalizeHold(hold[0], target, hold[1], stamp) === "duplicate";
  if (!duplicate) {
    await c.execute(
      `declare
        amount ad_hold.micros%type;
       begin
        update ad_hold set state=:target where occurrence=:occ returning micros into amount;
        insert into ad_settlement(occurrence,result_state,debit_micros,recorded_ms)
          values (:occ,:target,case when :target='spent' then amount else 0 end,:stamp);
       end;`,
      { occ, target, stamp },
    );
  }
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
