-- Read-only. Run from SQL*Plus in the disposable settlement guest after
-- reconciliation. Requires the synthetic reserve/confirm/replay workload.
whenever sqlerror exit failure
alter session set container=FREEPDB1;
set serveroutput on
declare
  total number;
  broken number;
  missing number;
  paid number;
begin
  select count(*), count(case when o.status <> 'done' or r.event_id is null
    or o.tenant_id <> r.tenant_id or o.event_type <> r.event_type
    or o.campaign_id <> r.campaign_id or nvl(d.n,0) <> 1 then 1 end)
  into total,broken
  from pp_demo.ad_outbox o
  left join pp_demo.ad_event_receipt r on r.event_id=o.event_id
  left join (select event_id,count(*) n from pp_demo.ad_event_history
    where action='done' group by event_id) d on o.event_id=d.event_id;
  select count(case when e.occurrence is null or e.reserves<>1 or e.settlements<>1
    or e.impressions<>case when h.state='spent' then 1 else 0 end
    or e.expiries<>case when h.state='released' then 1 else 0 end
    or h.state='held' then 1 end),count(case when h.state='spent' then 1 end)
  into missing,paid from pp_demo.ad_hold h
  left join (select occurrence,
    count(case when event_type='AdReserved' then 1 end) reserves,
    count(case when event_type='AdImpressionConfirmed' then 1 end) impressions,
    count(case when event_type='AdReservationExpired' then 1 end) expiries,
    count(case when event_type='SettlementRecorded' then 1 end) settlements
    from pp_demo.ad_outbox group by occurrence) e on e.occurrence=h.occurrence;
  dbms_output.put_line('Spent='||paid||' events='||total||' invalid='||broken||' inconsistent holds='||missing);
  if paid=0 or total=0 or broken<>0 or missing<>0 then
    raise_application_error(-20062,'Invalid events='||broken||', inconsistent holds='||missing);
  end if;
end;
/
