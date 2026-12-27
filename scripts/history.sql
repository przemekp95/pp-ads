whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
create table if not exists PP_STREAM.stream_history (
  title_id varchar2(64) primary key,
  revision_no number(15) not null check (revision_no > 0),
  position_ms number(10) check (position_ms >= 0),
  device_id varchar2(36),
  changed_utc timestamp,
  check ((position_ms is null and device_id is null and changed_utc is null)
      or (position_ms is not null and device_id is not null and changed_utc is not null))
) tablespace USERS;
exit success
