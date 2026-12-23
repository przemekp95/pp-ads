#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
test -f .local/db.env || { echo "Run npm run db first" >&2; exit 1; }

if [[ ! -e .local/stream.env ]]; then
  secret=$(openssl rand -hex 14)
  (set -C; printf 'STREAM_PASS=S%s\n' "$secret" > .local/stream.env)
fi
credential=$(<.local/stream.env)
[[ $credential =~ ^STREAM_PASS=S[0-9a-f]{28}$ ]] || {
  echo "Invalid .local/stream.env" >&2
  exit 1
}

# One-time bootstrap only. Never change credentials, grants or data of an existing owner.
# Keep SQL including the password off argv and out of logs.
if ! docker compose --env-file .local/db.env exec -T oracle sqlplus -s -L / as sysdba >/dev/null <<SQL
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
then
  echo "Oracle bootstrap failed. Check FREEPDB1 and PP_STREAM before retrying." >&2
  exit 1
fi

unset DB_PASS STREAM_PASS
exec node --env-file=.local/db.env --env-file=.local/stream.env tests/isolation.mjs
