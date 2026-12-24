whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
create table if not exists PP_STREAM.hook_delivery (
 source_id varchar2(1),
 event_id varchar2(64),
 delivery_state varchar2(10) not null check(delivery_state in ('retry','sent','dlq','quarantine')),
 attempts number(1) not null check(attempts between 0 and 8),
 next_ms number(16),
 check ((delivery_state='retry' and next_ms is not null) or (delivery_state<>'retry' and next_ms is null)),
 primary key(source_id,event_id),
 foreign key(source_id,event_id) references PP_STREAM.hook_outbox(source_id,event_id)
) tablespace USERS;
create table if not exists PP_STREAM.hook_replay (
 replay_id raw(16) default sys_guid() primary key,
 source_id varchar2(1) not null,
 event_id varchar2(64) not null,
 actor varchar2(128) not null,
 reason varchar2(512) not null,
 at_ms number(16) not null,
 prior_attempts number(1) not null,
 foreign key(source_id,event_id) references PP_STREAM.hook_delivery(source_id,event_id)
) tablespace USERS;
create table if not exists PP_STREAM.hook_checkpoint (
 source_id varchar2(1) check(source_id in ('A','B')),
 feed_id varchar2(64),
 seq_no number(16) not null,
 primary key(source_id,feed_id)
) tablespace USERS;
create table if not exists PP_STREAM.hook_comparison (
 report_id raw(16) default sys_guid() primary key,
 source_id varchar2(1) not null check(source_id in ('A','B')),
 feed_id varchar2(64) not null,
 report_kind varchar2(7) not null check(report_kind in ('hourly','nightly')),
 at_ms number(16) not null,
 report_body clob not null check(report_body is json)
) tablespace USERS;
exit success
