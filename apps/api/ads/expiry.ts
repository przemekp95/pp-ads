import { oracleMillis } from "./clock.js";
import { transaction } from "./db.js";

// Claim campaigns in the same order of ownership as confirmation. Never wait
// behind a writer. Recheck after the lock, so another replica can win safely.
export async function expireReservations() {
  await transaction(async (c) => {
    await c.execute(
      `declare
      remaining pls_integer := 128;
      stamp number;
    begin
      select ${oracleMillis} into stamp from dual;
      for campaign in (
        select id from house_campaign
        where id in (select campaign_id from ad_hold
          where case when state='held' then expires_ms end <= stamp)
        for update skip locked
      ) loop
        for item in (select occurrence from ad_hold
          where campaign_id=campaign.id and state='held'
            and expires_ms<=stamp and rownum<=remaining) loop
          update ad_hold set state='released' where occurrence=item.occurrence;
          insert into ad_settlement(occurrence,result_state,debit_micros,recorded_ms)
            values(item.occurrence,'released',0,stamp);
          insert into ad_outbox(event_id,tenant_id,campaign_id,occurrence,event_type,created_ms)
          select e.kind||':'||item.occurrence,h.tenant_id,h.id,item.occurrence,e.kind,stamp
          from house_campaign h cross join (select 'AdReservationExpired' kind from dual union all select 'SettlementRecorded' from dual) e
          where h.id=campaign.id;
          remaining:=remaining-1;
        end loop;
        exit when remaining=0;
      end loop;
    end;`,
    );
  });
}

export function startExpiry(run = expireReservations) {
  let pending: Promise<void> | undefined;
  const tick = () => {
    pending ??= run()
      .catch(() =>
        console.error("Reservation expiry failed; retrying next batch"),
      )
      .finally(() => {
        pending = undefined;
      });
  };
  const timer = setInterval(tick, 5000);
  timer.unref();
  tick();
  return async () => {
    clearInterval(timer);
    await pending;
  };
}
