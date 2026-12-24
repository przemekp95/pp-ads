whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
create table if not exists PP_STREAM.media_copy (
 publisher_id varchar2(64) default 'pp' not null,
 title_id varchar2(64), revision_no number(10), digest varchar2(64) not null,
 video blob not null, cover blob not null,
 primary key(publisher_id,title_id,revision_no),
 foreign key(publisher_id,title_id,revision_no) references PP_STREAM.media_gate(publisher_id,title_id,revision_no)
) tablespace USERS lob(video) store as (tablespace USERS) lob(cover) store as (tablespace USERS);
create table if not exists PP_STREAM.media_release (
 publisher_id varchar2(64) default 'pp' not null,
 title_id varchar2(64), revision_no number(10) not null, access_key varchar2(64) not null,
 primary key(publisher_id,title_id),
 foreign key(publisher_id,title_id,revision_no) references PP_STREAM.media_copy(publisher_id,title_id,revision_no)
) tablespace USERS;
create table if not exists PP_STREAM.media_release_log (
 publisher_id varchar2(64) default 'pp' not null,
 seq number generated always as identity primary key,
 title_id varchar2(64) not null, revision_no number(10) not null, actor varchar2(24) not null,
 operation varchar2(16) not null,changed_utc timestamp default sys_extract_utc(systimestamp) not null,
 foreign key(publisher_id,title_id,revision_no) references PP_STREAM.media_copy(publisher_id,title_id,revision_no)
) tablespace USERS;
exit success
