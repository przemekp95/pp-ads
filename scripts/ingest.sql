whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
-- Only increase the original 2 MiB demo quota, never shrink a custom quota.
declare
  bytes_limit number;
begin
  select max(max_bytes) into bytes_limit from dba_ts_quotas where username='PP_STREAM' and tablespace_name='USERS';
  if bytes_limit=2097152 then execute immediate 'alter user PP_STREAM quota 256M on USERS'; end if;
end;
/
create table if not exists PP_STREAM.media_role (
 principal varchar2(24) primary key,
 enabled number(1) not null check(enabled in (0,1)),
 revision number not null
) tablespace USERS;
merge into PP_STREAM.media_role r using (select 'operator' principal from dual) d
on(r.principal=d.principal) when not matched then insert values(d.principal,0,0);
create table if not exists PP_STREAM.media_role_audit (
 revision number primary key, actor varchar2(24) not null,
 principal varchar2(24) not null,enabled number(1) not null,
 changed_utc timestamp default sys_extract_utc(systimestamp) not null
) tablespace USERS;
create table if not exists PP_STREAM.media_ingest (
 ingest_id varchar2(36) primary key, actor varchar2(24) not null,
 role_revision number not null, digest varchar2(64) not null,
 expected_digest varchar2(64) not null, verdict varchar2(12) not null check(verdict in ('accepted','quarantine')),
 reason varchar2(40) not null,duration_ms number, source_data blob not null,
 created_utc timestamp default sys_extract_utc(systimestamp) not null
) tablespace USERS lob(source_data) store as (tablespace USERS);
exit success
