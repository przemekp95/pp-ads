whenever sqlerror exit failure
set serveroutput on
declare
  cursor_id varchar2(13);
  child_id number;
  ranges number;
  scans number;
begin
  select sql_id,child_number into cursor_id,child_id from v$sql
    where parsing_schema_name='PP_DEMO' and sql_text like 'select %b.spent_count,b.debit_micros,%'
      and executions>0 and last_active_time >= sysdate - 2/1440
    order by last_active_time desc, executions desc fetch first 1 row only;
  select count(case when object_name='AD_HOLD_BALANCE' and operation='INDEX' and options='RANGE SCAN' then 1 end),
         count(case when object_name='AD_HOLD' and operation='TABLE ACCESS' and options like 'FULL%' then 1 end)
    into ranges, scans from v$sql_plan where sql_id=cursor_id and child_number=child_id;
  dbms_output.put_line(cursor_id||' receipt balance ranges='||ranges||' full hold scans='||scans);
  if ranges<>1 or scans>0 then raise_application_error(-20062,'Unexpected receipt plan'); end if;
end;
/
declare
  good number;
begin
  for c in (
    select sql_id,child_number from v$sql where parsing_schema_name='PP_DEMO'
      and upper(sql_text) like 'SELECT %STATE,EXPIRES_MS,MICROS FROM AD_HOLD%'
      and executions>0 and last_active_time >= sysdate-2/1440
    order by last_active_time desc, executions desc fetch first 1 row only
  ) loop
    select count(*) into good from v$sql_plan where sql_id=c.sql_id and child_number=c.child_number
      and operation='INDEX' and options='UNIQUE SCAN' and object_name='AD_HOLD_EVENT_KEY';
    dbms_output.put_line(c.sql_id||' settlement unique lookups='||good);
  end loop;
  if nvl(good,0)=0 then raise_application_error(-20062,'Expected exact hold lookup'); end if;
end;
/
