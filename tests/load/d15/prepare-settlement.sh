#!/usr/bin/env bash
# One-time space reservation on an idle, disposable Oracle Free fixture.
set -euo pipefail
[[ $(hostname -s) == pp-hpa && $(id -un) == lab && ${PP_DISPOSABLE:-} == pp-hpa ]]
k() { sudo -n k3s kubectl -n pp-d15 --request-timeout=30s "$@"; }
[[ $(k get nodes -o name) == node/pp-hpa ]]
k exec -i pp-demo -- bash -c 'sqlplus -s / as sysdba' <<'SQL'
whenever oserror exit failure
whenever sqlerror exit failure
alter session set container=FREEPDB1;
declare
  free_bytes number;
  active_holds number;
  targets number;
  largest number;
  cursor segments is
    select table_name as name,'table' as kind from dba_tables
      where owner='PP_DEMO' and table_name in ('AD_HOLD','AD_SETTLEMENT','AD_OUTBOX','AD_CHOICE')
    union all
    select index_name,'index' from dba_indexes
      where owner='PP_DEMO' and table_name in ('AD_HOLD','AD_SETTLEMENT','AD_OUTBOX','AD_CHOICE')
        and index_type='NORMAL';
begin
  select count(*) into active_holds from pp_demo.ad_hold where state='held';
  select nvl(sum(bytes),0) into free_bytes from dba_free_space where tablespace_name='USERS';
  targets:=0;
  for s in segments loop
    select nvl(max(bytes),0) into largest from dba_segments
      where owner='PP_DEMO' and segment_name=s.name and tablespace_name='USERS';
    if largest=0 or largest>=16777216 then
      raise_application_error(-20062,'Expected a seeded small fixture without previous allocation');
    end if;
    targets:=targets+1;
  end loop;
  -- Four tables and eleven indexes including AD_HOLD_EVENT_KEY and AD_EVENT_IDENTITY.
  -- Leave 32 MiB for growth after allocating each 16 MiB extent.
  if targets<>15 or active_holds<>0 or free_bytes<(targets*16+32)*1048576 then
    raise_application_error(-20062,'Check schema, active holds and USERS free space');
  end if;
  for s in segments loop
    execute immediate 'alter '||s.kind||' pp_demo.'||dbms_assert.simple_sql_name(s.name)||
      ' allocate extent (size 16M)';
  end loop;
end;
/
SQL
