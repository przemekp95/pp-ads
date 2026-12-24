-- Read-only SQL*Plus check on the disposable K3s Oracle instance after traffic.
-- Use an existing diagnostic connection with V$SQL and V$SQL_PLAN visibility.
whenever sqlerror exit failure
set serveroutput on
declare
  cursor_id varchar2(13);
  child_id number;
  balance_scans number;
  hold_scans number;
  head_indexes number;
  head_reads number;
begin
  select sql_id, child_number into cursor_id, child_id
  from v$sql
  where parsing_schema_name='PP_DEMO' and sql_text like 'with eligible as (%'
    and instr(sql_fulltext,'used_total')>0 and executions>0
    and instr(sql_fulltext,'leading(e a) use_nl(a) index(a ad_hold_balance)')>0
    and last_active_time >= sysdate - 2/1440
  order by last_active_time desc, executions desc fetch first 1 row only;
  select count(case when object_name='AD_HOLD_BALANCE' and operation='INDEX'
                         and options='RANGE SCAN' then 1 end),
         count(case when object_name='AD_HOLD' and operation='TABLE ACCESS'
                         and options like '%FULL%' then 1 end),
         count(case when object_name='HOUSE_HEAD_VERSION' and operation='INDEX' then 1 end),
         count(case when object_name='HOUSE_CAMPAIGN' and operation='TABLE ACCESS' then 1 end)
    into balance_scans, hold_scans, head_indexes, head_reads
    from v$sql_plan where sql_id=cursor_id and child_number=child_id;
  dbms_output.put_line(cursor_id||' balance ranges='||balance_scans||' full hold scans='||hold_scans);
  dbms_output.put_line('head indexes='||head_indexes||' head reads='||head_reads);
  if balance_scans=0 or hold_scans>0 or head_indexes=0 or head_reads>0 then
    raise_application_error(-20062,'Unexpected reservation plan');
  end if;
end;
/
