whenever sqlerror exit failure
set pages 0 feedback off lines 300
alter session set container=FREEPDB1;
set serveroutput on size unlimited
declare
 stop_at timestamp with time zone:=systimestamp+numtodsinterval(62,'SECOND');
 ticks number:=0;
begin
 while systimestamp<stop_at loop
 ticks:=ticks+1;
 for r in (
 select w.sid waiter,w.serial# ws,w.sql_id wsql,w.row_wait_obj# obj,w.seconds_in_wait secs,
 b.sid blocker,b.serial# bs,b.sql_id bsql,b.prev_sql_id prev_id,b.event ev,b.state st,b.machine host,b.p1 file_no,b.p2 block_no,b.p3 class_no
 from v$session w join v$session b on b.sid=w.blocking_session
 where w.state='WAITING' and w.event='enq: TX - row lock contention' and w.username='PP_DEMO'
 and w.blocking_session_status='VALID' and w.blocking_instance=sys_context('USERENV','INSTANCE')
 ) loop
 dbms_output.put_line(to_char(systimestamp,'HH24:MI:SS.FF3')||'|'||r.waiter||','||r.ws||'|'||r.wsql||'|'||r.obj||'|'||r.blocker||','||r.bs||'|'||r.bsql||'|'||r.prev_id||'|'||r.ev||'|'||r.st||'|'||r.host||'|'||r.file_no||'|'||r.block_no||'|'||r.class_no);
 end loop;
 dbms_session.sleep(0.025);
 end loop;
 dbms_output.put_line('ticks='||ticks);
end;
/
select 'obj|'||object_id||'|'||object_name from dba_objects where owner='PP_DEMO' and object_type in ('TABLE','INDEX');
select distinct 'sql|'||sql_id||'|'||substr(regexp_replace(sql_text,'[[:space:]]+',' '),1,86) from v$sql where parsing_schema_name='PP_DEMO' and executions>10;
select 'extent|'||file_id||'|'||block_id||'|'||(block_id+blocks-1)||'|'||segment_name||'|'||segment_type
from dba_extents where owner='PP_DEMO';
