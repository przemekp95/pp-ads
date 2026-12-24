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
exit success
