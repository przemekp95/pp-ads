whenever sqlerror exit failure
alter session set container=FREEPDB1;
set serveroutput on
declare
 idx number;
 reads number;
 sid varchar2(13);
 child number;
begin
 select sql_id,child_number into sid,child from v$sql
 where parsing_schema_name='PP_DEMO' and upper(sql_text) like 'SELECT /*+ INDEX(H AD_HOLD_VERIFY) */ 1 %'
 and executions>0 order by executions desc fetch first 1 row only;
 select count(case when operation='INDEX' and object_name='AD_HOLD_VERIFY' then 1 end),
 count(case when operation='TABLE ACCESS' then 1 end)
 into idx,reads from v$sql_plan where sql_id=sid and child_number=child;
 dbms_output.put_line('guard '||sid||' index='||idx||' table='||reads);
 if idx<>1 or reads<>0 then raise_application_error(-20093,'Unexpected settlement verification plan'); end if;
 select sql_id,child_number into sid,child from v$sql
 where parsing_schema_name='PP_DEMO' and upper(sql_text) like 'SELECT /*+ INDEX(A AD_CHOICE_VERIFY) */ COUNT%'
 and executions>0 order by executions desc fetch first 1 row only;
 select count(case when operation='INDEX' and object_name='AD_CHOICE_VERIFY' then 1 end),
 count(case when operation='TABLE ACCESS' and object_name='AD_CHOICE' then 1 end)
 into idx,reads from v$sql_plan where sql_id=sid and child_number=child;
 dbms_output.put_line('choice guard '||sid||' index='||idx||' table='||reads);
 if idx<>1 or reads<>0 then raise_application_error(-20093,'Unexpected choice verification plan'); end if;
end;
/
select sum(bytes)/1048576 allocated_mib from dba_segments where owner='PP_DEMO';
