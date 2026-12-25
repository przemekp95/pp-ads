whenever sqlerror exit failure
alter session set container=FREEPDB1;
set serveroutput on
declare
 groups_seen number:=0;
begin
 for p in (
 with costs as (
  select campaign_id,sum(case when state in ('held','spent') then micros else 0 end) used,
   sum(case when state='spent' then micros else 0 end) spent
  from pp_demo.ad_hold group by campaign_id
 ), ledger as (
  select h.campaign_id,sum(s.debit_micros) debit from pp_demo.ad_hold h
  join pp_demo.ad_settlement s on s.occurrence=h.occurrence group by h.campaign_id
 )
 select substr(r.campaign_id,1,34) parent_key,count(*) lanes,sum(r.budget) cap_total,
 sum(nvl(c.used,0)) used,max(nvl(c.used,0)-least(r.budget,r.daily)) excess,
 max(abs(nvl(c.spent,0)-nvl(l.debit,0))) discrepancy
 from pp_demo.house_revision r left join costs c on c.campaign_id=r.campaign_id
 left join ledger l on l.campaign_id=r.campaign_id where r.version=1
 group by substr(r.campaign_id,1,34)
 ) loop
 groups_seen:=groups_seen+1;
 dbms_output.put_line('lanes='||p.lanes||' used='||p.used||' cap='||p.cap_total||' discrepancy='||p.discrepancy);
 if p.lanes<>&pool_count or p.cap_total<>10000000000 or p.excess>0 or p.discrepancy<>0 then
 raise_application_error(-20091,'Pool invariant failed');
 end if;
 end loop;
 if groups_seen<>3 then raise_application_error(-20092,'Missing pool group');end if;
end;
/
