#!/bin/bash
set -euo pipefail
credential=$(cat)
[[ $credential =~ ^STREAM_PASS=S[0-9a-f]{28}$ ]] || {
  echo "Invalid STREAM_PASS" >&2
  exit 1
}

# One-time bootstrap only. Never change credentials, grants or data of an existing owner.
# Keep SQL including the password off argv and out of logs.
cat <<SQL
whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
alter session set container=FREEPDB1;
declare
  existing number;
begin
  select count(*) into existing from dba_users where username='PP_STREAM';
  if existing=0 then
    execute immediate 'create user PP_STREAM identified by "${credential#STREAM_PASS=}" quota 2M on USERS';
    execute immediate 'grant create session to PP_STREAM';
    execute immediate 'create table PP_STREAM.STREAM_CATALOG (FILM_ID varchar2(64) primary key, TITLE varchar2(200) not null) tablespace USERS';
    execute immediate 'insert into PP_STREAM.STREAM_CATALOG (FILM_ID, TITLE) values (''orbita'', ''Orbita'')';
    commit;
  end if;
end;
/
exit success
SQL
