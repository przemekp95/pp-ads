import { NotFoundException } from "@nestjs/common";
import type db from "oracledb";
import { finalizeHold, type FinalState } from "./reservations.js";

export async function migrateLedger(c: db.Connection) {
  await c.execute(`create table if not exists ad_settlement (
 occurrence varchar2(36) primary key references ad_hold(occurrence),
 result_state varchar2(10) not null check(result_state in ('spent','released')),
 debit_micros number(15) not null check(debit_micros>=0),
 recorded_ms number(16) not null)`);
}

export async function receipt(
  c: db.Connection,
  campaign: string,
  occ: string,
  target?: FinalState,
) {
  // Serialize with new holds and budget edits, even across the expiry boundary.
  await c.execute(
    "select version from house_campaign where id=:campaign for update wait 2",
    { campaign },
  );
  const hold = (
    await c.execute<["held" | FinalState, number, number]>(
      "select state,expires_ms,micros from ad_hold where occurrence=:occ and campaign_id=:campaign",
      { occ, campaign },
    )
  ).rows?.[0];
  if (!hold) throw new NotFoundException();
  const [state, expires, micros] = hold;
  const stamp = Date.now();
  const duplicate =
    !!target && finalizeHold(state, target, expires, stamp) === "duplicate";
  if (target && !duplicate) {
    await c.execute("update ad_hold set state=:target where occurrence=:occ", {
      target,
      occ,
    });
    await c.execute(
      "insert into ad_settlement(occurrence,result_state,debit_micros,recorded_ms) values (:occ,:target,:debit,:stamp)",
      { occ, target, debit: target === "spent" ? micros : 0, stamp },
    );
  }
  const summary = (
    await c.execute<[number, number, number, number]>(
      `select count(case when a.state='spent' then 1 end),
 nvl(sum(s.debit_micros),0),
 nvl(sum(case when a.state='held' and a.expires_ms>:stamp then a.micros end),0),
 count(case when (a.state='held' and s.occurrence is null)
 or (a.state=s.result_state and s.debit_micros=case when a.state='spent' then a.micros else 0 end)
 then null else 1 end)
 from ad_hold a left join ad_settlement s on s.occurrence=a.occurrence
 where a.campaign_id=:campaign`,
      { campaign, stamp },
    )
  ).rows?.[0];
  if (!summary) throw Error("Missing ledger balance");
  const [count, spentMicros, reservedMicros, mismatches] = summary;
  return {
    state: target ?? (state === "held" && expires <= stamp ? "expired" : state),
    duplicate,
    campaign,
    count,
    spentMicros,
    reservedMicros,
    reconciled: mismatches === 0,
  };
}
