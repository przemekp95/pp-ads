whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
create table if not exists PP_STREAM.MEDIA_REVISION (
 publisher_id varchar2(64) not null,
 title_id varchar2(64) not null,
 revision_no number(10) check (revision_no>0),
 actor_id varchar2(64) not null,
 created_utc timestamp default sys_extract_utc(systimestamp) not null,
 payload clob not null check (payload is json),
 primary key(publisher_id,title_id,revision_no)
) tablespace USERS lob(payload) store as (tablespace USERS);
exit success
