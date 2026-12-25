import { missingObjects } from "./bootstrap.js";
import type db from "oracledb";
import { dirtySql } from "./reporting.js";

// A hold contributes its expected amount to budget, while a settlement
// contributes the actual debit. Keep their discrepancies visible separately.
const holdTrigger = `create trigger if not exists ad_hold_delta
after insert or update or delete on ad_hold for each row
declare
 p_campaign varchar2(36):=nvl(:new.campaign_id,:old.campaign_id);
 p_day varchar2(10):=nvl(:new.day_key,:old.day_key);
 hold_delta number:=0;
 final_delta number:=0;
 match_delta number:=0;
 delta number:=0;
 cost number:=0;
 bad number:=0;
 result varchar2(10);
 debit number;
 function mismatch(st varchar2,price number) return number is
 begin
  if st is null or (st='held' and result is null)
   or (st=result and debit=case when st='spent' then price else 0 end) then return 0; end if;
  return 1;
 end;
begin
 if updating and (:old.campaign_id<>:new.campaign_id or :old.occurrence<>:new.occurrence
    or :old.day_key<>:new.day_key) then raise_application_error(-20051,'Immutable hold identity'); end if;
 select id into p_campaign from house_campaign where id=p_campaign for update wait 2;
 if not inserting then
   select max(result_state),max(debit_micros) into result,debit from ad_settlement where occurrence=:old.occurrence;
 end if;
 if :new.state='spent' then delta:=1; cost:=:new.micros; end if;
 if :old.state='spent' then delta:=delta-1; cost:=cost-:old.micros; end if;
 bad:=mismatch(:new.state,:new.micros)-mismatch(:old.state,:old.micros);
 if inserting then hold_delta:=1; elsif deleting then hold_delta:=-1; end if;
 if :new.state<>'held' then
   final_delta:=1;
   match_delta:=1-mismatch(:new.state,:new.micros);
 end if;
 if :old.state<>'held' then
   final_delta:=final_delta-1;
   match_delta:=match_delta-1+mismatch(:old.state,:old.micros);
 end if;
 update ad_balance set hold_count=hold_count+hold_delta,final_count=final_count+final_delta,
   matched_count=matched_count+match_delta,spent_count=spent_count+delta,spent_micros=spent_micros+cost,
   mismatches=mismatches+bad where campaign_id=p_campaign;
 if sql%rowcount=0 then
   insert into ad_balance(campaign_id,spent_count,spent_micros,mismatches,hold_count,final_count,matched_count)
    values(p_campaign,delta,cost,bad,hold_delta,final_delta,match_delta);
 end if;
 if cost<>0 then
   update ad_daily set spent_micros=spent_micros+cost where campaign_id=p_campaign and day_key=p_day;
   if sql%rowcount=0 then insert into ad_daily values(p_campaign,p_day,cost); end if;
 end if;
 ${dirtySql}
end;`;

const settlementTrigger = `create trigger if not exists ad_settlement_delta
after insert or update or delete on ad_settlement for each row
declare
 p_campaign varchar2(36);
 settlement_delta number:=0;
 st varchar2(10);
 cost number;
 bad number;
 function mismatch(result varchar2, debit number) return number is
 begin
  if (st='held' and result is null)
    or (st=result and debit=case when st='spent' then cost else 0 end) then return 0; end if;
  return 1;
 end;
begin
 if updating and :old.occurrence<>:new.occurrence then raise_application_error(-20052,'Immutable settlement identity'); end if;
 select campaign_id into p_campaign from ad_hold where occurrence=nvl(:new.occurrence,:old.occurrence);
 select id into p_campaign from house_campaign where id=p_campaign for update wait 2;
 select state,micros into st,cost from ad_hold
 where occurrence=nvl(:new.occurrence,:old.occurrence);
 bad:=mismatch(:new.result_state,:new.debit_micros)-mismatch(:old.result_state,:old.debit_micros);
 if inserting then settlement_delta:=1; elsif deleting then settlement_delta:=-1; end if;
 update ad_balance set settlement_count=settlement_count+settlement_delta,
   matched_count=matched_count-case when st<>'held' then bad else 0 end,
   debit_micros=debit_micros+nvl(:new.debit_micros,0)-nvl(:old.debit_micros,0),
   mismatches=mismatches+bad where campaign_id=p_campaign;
 if sql%rowcount<>1 then raise_application_error(-20053,'Missing balance'); end if;
 ${dirtySql}
end;`;

export async function migrateBalances(c: db.Connection) {
  const create = await missingObjects(c);
  await ensureBalanceTables(c, create);
  await ensureBalanceTriggers(c, create);
  await reconcileBalances(c);
}

type Create = Awaited<ReturnType<typeof missingObjects>>;

async function ensureBalanceTables(c: db.Connection, create: Create) {
  const counters = `hold_count number default 0 not null,final_count number default 0 not null,
 settlement_count number default 0 not null,matched_count number default 0 not null`;
  await create(`create table if not exists ad_balance(
 campaign_id varchar2(36) primary key references house_campaign(id),
 spent_count number default 0 not null, spent_micros number default 0 not null,
 debit_micros number default 0 not null, mismatches number default 0 not null,${counters})`);
  await create(`create table if not exists ad_daily(
 campaign_id varchar2(36) references house_campaign(id),day_key varchar2(10),
 spent_micros number not null,primary key(campaign_id,day_key))`);

  // Upgrade legacy ledgers once. Interrupted DDL must resume even if the
  // columns committed before both delta triggers were upgraded.
  const columns = await c.execute(
    "select 1 from user_tab_columns where table_name='AD_BALANCE' and column_name='MATCHED_COUNT'",
  );
  if (!columns.rows?.length) {
    try {
      await c.execute(`alter table ad_balance add (${counters})`);
    } catch (error) {
      if ((error as { errorNum?: number }).errorNum !== 1430) throw error;
    }
  }
}

async function ensureBalanceTriggers(c: db.Connection, create: Create) {
  const legacy = await c.execute<
    [string]
  >(`select trigger_name from user_triggers t
 where trigger_name in ('AD_HOLD_DELTA','AD_SETTLEMENT_DELTA')
 and not exists (select 1 from user_source s where s.name=t.trigger_name
 and s.type='TRIGGER' and lower(s.text) like '%matched_count%')`);
  for (const [name, ddl] of [
    ["AD_HOLD_DELTA", holdTrigger],
    ["AD_SETTLEMENT_DELTA", settlementTrigger],
  ]) {
    if (legacy.rows?.some(([trigger]) => trigger === name))
      await c.execute(
        ddl.replace(
          "create trigger if not exists",
          "create or replace trigger",
        ),
      );
    else await create(ddl);
  }
  const valid = await c.execute<
    [number]
  >(`select count(*) from user_triggers t join user_objects o on o.object_name=t.trigger_name
 where t.trigger_name in ('AD_HOLD_DELTA','AD_SETTLEMENT_DELTA') and o.object_type='TRIGGER' and o.status='VALID' and t.status='ENABLED'`);
  if (valid.rows?.[0][0] !== 2) {
    const errors = await c.execute(
      "select name,line,text from user_errors where name in ('AD_HOLD_DELTA','AD_SETTLEMENT_DELTA')",
    );
    throw Error("Balance triggers unavailable " + JSON.stringify(errors.rows));
  }
}

async function reconcileBalances(c: db.Connection) {
  // Detect incomplete restores in a single consistent snapshot. Normal pod
  // restarts never take the rebuild lock when the projections match.
  const totals = `select h.campaign_id,count(case when h.state='spent' then 1 end) spent_count,
       sum(case when h.state='spent' then h.micros else 0 end) spent_micros,nvl(sum(s.debit_micros),0) debit_micros,
       count(case when (h.state='held' and s.occurrence is null)
       or (h.state=s.result_state and s.debit_micros=case when h.state='spent' then h.micros else 0 end)
       then null else 1 end) mismatches,
       count(*) hold_count,count(case when h.state<>'held' then 1 end) final_count,
       count(s.result_state) settlement_count,
       count(case when h.state<>'held' and h.state=s.result_state
       and s.debit_micros=case when h.state='spent' then h.micros else 0 end then 1 end) matched_count
     from ad_hold h left join ad_settlement s on s.occurrence=h.occurrence group by h.campaign_id
     union all
     -- A pending revision after deletion of the last hold still needs a zero projection.
     select q.campaign_id,0,0,0,0,0,0,0,0
     from ad_report_signal q join house_campaign c on c.id=q.campaign_id
     where not exists (select 1 from ad_hold h where h.campaign_id=q.campaign_id)`;
  const days = `select campaign_id,day_key,sum(micros) spent_micros from ad_hold
      where state='spent' group by campaign_id,day_key`;
  const diff = await c.execute(`with expected as (
    select campaign_id,'*' day_key,spent_count,spent_micros,debit_micros,mismatches,hold_count,final_count,settlement_count,matched_count from (${totals})
    union all select campaign_id,day_key,0,spent_micros,0,0,0,0,0,0 from (${days})
  ), actual as (
    select campaign_id,'*' day_key,spent_count,spent_micros,debit_micros,mismatches,hold_count,final_count,settlement_count,matched_count from ad_balance
    union all select campaign_id,day_key,0,spent_micros,0,0,0,0,0,0 from ad_daily where spent_micros<>0
  )
  select 1 from (
    select * from (select * from expected minus select * from actual)
    union all select * from (select * from actual minus select * from expected)
  ) where rownum=1`);
  if (!diff.rows?.length) return;
  await c.execute(`declare p_campaign varchar2(36);
  begin
    lock table ad_hold,ad_settlement in exclusive mode wait 10;
    delete from ad_balance;
    delete from ad_daily;
    insert into ad_balance(campaign_id,spent_count,spent_micros,debit_micros,mismatches,hold_count,final_count,settlement_count,matched_count) ${totals};
    insert into ad_daily ${days};
    for item in (select campaign_id from ad_balance) loop
      p_campaign:=item.campaign_id;
      ${dirtySql}
    end loop;
  end;`);
}
