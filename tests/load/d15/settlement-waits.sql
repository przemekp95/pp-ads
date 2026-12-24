-- Disposable single-instance Oracle Free only, under a diagnostic login.
-- Start just before one short step. SQL*Plus prints results at the end.
whenever sqlerror exit failure
set serveroutput on size unlimited
declare
  ends_at timestamp with time zone := systimestamp + interval '15' second;
begin
  while systimestamp < ends_at loop
    for w in (
      select sid, serial#, seq#, event, p1, p2, p3, sql_id, wait_time_micro,
             blocking_session_status, blocking_session
      from v$session
      where username='PP_DEMO' and state='WAITING' and wait_time_micro>20000
        and event in ('buffer busy waits','enq: TX - row lock contention','read by other session')
    ) loop
      dbms_output.put_line(to_char(systimestamp,'hh24:mi:ss.ff3')||
        ' waiter='||w.sid||','||w.serial#||' seq='||w.seq#||' '||w.event||
        ' params='||w.p1||','||w.p2||','||w.p3||' sql='||w.sql_id||
        ' us='||w.wait_time_micro||' '||w.blocking_session_status||
        ' blocker='||nvl(to_char(w.blocking_session),'?'));
      if w.event='buffer busy waits' then
        -- A TX blocker may itself be a buffer waiter. Require the exact wait.
        for b in (
          select blocker_sid, blocker_sess_serial#
          from v$session_blockers
          where sid=w.sid and sess_serial#=w.serial# and wait_id=w.seq#
        ) loop
          dbms_output.put_line('  buffer blocker='||b.blocker_sid||','||b.blocker_sess_serial#);
        end loop;
      end if;
    end loop;
    dbms_session.sleep(.05);
  end loop;
end;
/
