-- Only for a newly created gvenzl image in steady.sh.
whenever sqlerror exit failure
alter database add logfile group 3 '/opt/oracle/oradata/FREE/steady03.log' size 1024M;
alter database add logfile group 4 '/opt/oracle/oradata/FREE/steady04.log' size 1024M;
alter database add logfile group 5 '/opt/oracle/oradata/FREE/steady05.log' size 1024M;
alter system switch logfile;
alter system checkpoint;
select group#,status from v$log;
begin
 for i in 1..3 loop
  for f in (select group# g from v$log where group# in (1,2) and status='INACTIVE') loop
   execute immediate 'alter database drop logfile group '||f.g;
  end loop;
  exit when i=3;
  execute immediate 'alter system switch logfile';
  execute immediate 'alter system checkpoint';
 end loop;
end;
/
alter session set container=FREEPDB1;
begin
 for f in (select file_name,tablespace_name from dba_data_files where tablespace_name in ('USERS','UNDOTBS1')) loop
  execute immediate 'alter database datafile '''||f.file_name||''' resize '||case when f.tablespace_name='UNDOTBS1' then '7168M' else '4096M' end;
  execute immediate 'alter database datafile '''||f.file_name||''' autoextend on next 128M';
 end loop;
end;
/
