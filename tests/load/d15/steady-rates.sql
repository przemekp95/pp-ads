-- Complete UTC seconds between the first and last reservation, including empty bins.
whenever sqlerror exit failure
set pages 0 feedback off lines 200
alter session set container=FREEPDB1;
with bounds as (
 select floor(min(created_ms)/1000)+1 first_s,floor(max(created_ms)/1000)-1 last_s from pp_demo.ad_hold
), seconds as (
 select first_s+level-1 s from bounds where first_s<=last_s connect by level<=last_s-first_s+1
), holds as (
 select floor(created_ms/1000) s,count(*) n from pp_demo.ad_hold group by floor(created_ms/1000)
), receipts as (
 select floor(processed_ms/1000) s,count(*) n from pp_demo.ad_event_receipt group by floor(processed_ms/1000)
)
select count(*),round(avg(nvl(h.n,0)),2),min(nvl(h.n,0)),count(case when h.n>=500 then 1 end),
 round(avg(nvl(r.n,0)),2),min(nvl(r.n,0)),count(case when r.n>=1000 then 1 end),
 count(case when r.n>=1800 then 1 end)
from seconds t left join holds h on h.s=t.s left join receipts r on r.s=t.s;
