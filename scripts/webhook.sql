whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
create table if not exists PP_STREAM.hook_inbox (
 source_id varchar2(1) check (source_id in ('A','B')),
 event_id varchar2(64),
 resource_id varchar2(64) not null,
 resource_version number(16) not null check(resource_version>0),
 body_hash varchar2(64) not null,
 outcome varchar2(8) not null check(outcome in ('applied','stale')),
 created_at timestamp default sys_extract_utc(systimestamp) not null,
 primary key(source_id,event_id)
) tablespace USERS;
create table if not exists PP_STREAM.hook_resource (
 source_id varchar2(1),
 resource_id varchar2(64),
 resource_version number(16) not null check(resource_version>0),
 primary key(source_id,resource_id)
) tablespace USERS;
create table if not exists PP_STREAM.hook_outbox (
 source_id varchar2(1),
 event_id varchar2(64),
 resource_id varchar2(64) not null,
 resource_version number(16) not null,
 created_at timestamp default sys_extract_utc(systimestamp) not null,
 primary key(source_id,event_id),
 foreign key(source_id,event_id) references PP_STREAM.hook_inbox(source_id,event_id)
) tablespace USERS;
-- Keep delivery snapshots, including legacy rows, tied to the applied event.
declare
  n number;
begin
  select count(*) into n from dba_constraints
    where owner='PP_STREAM' and constraint_name='HOOK_RESOURCE_SOURCE_CK';
  if n=0 then
    execute immediate q'[alter table PP_STREAM.hook_resource add constraint hook_resource_source_ck
      check(source_id in ('A','B'))]';
  end if;
  select count(*) into n from dba_constraints
    where owner='PP_STREAM' and constraint_name='HOOK_INBOX_SNAPSHOT_UQ';
  if n=0 then
    execute immediate 'alter table PP_STREAM.hook_inbox add constraint hook_inbox_snapshot_uq
      unique(source_id,event_id,resource_id,resource_version,outcome)';
  end if;
  select count(*) into n from dba_tab_cols
    where owner='PP_STREAM' and table_name='HOOK_OUTBOX' and column_name='INBOX_OUTCOME';
  if n=0 then
    execute immediate q'[alter table PP_STREAM.hook_outbox add (
      inbox_outcome varchar2(8) invisible default 'applied' not null
      constraint hook_outbox_applied_ck check(inbox_outcome='applied'))]';
  end if;
  select count(*) into n from dba_constraints
    where owner='PP_STREAM' and constraint_name='HOOK_OUTBOX_SNAPSHOT_FK';
  if n=0 then
    execute immediate 'alter table PP_STREAM.hook_outbox add constraint hook_outbox_snapshot_fk
      foreign key(source_id,event_id,resource_id,resource_version,inbox_outcome)
      references PP_STREAM.hook_inbox(source_id,event_id,resource_id,resource_version,outcome)';
  end if;
end;
/
exit success
