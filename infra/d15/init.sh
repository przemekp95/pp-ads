#!/bin/bash
set -euo pipefail

bash /container-entrypoint-initdb.d/catalog.txt
sqlplus -s -L / as sysdba <<'SQL'
whenever sqlerror exit failure rollback
whenever oserror exit failure rollback
alter session set container=FREEPDB1;
@/container-entrypoint-initdb.d/ingest.txt
SQL
touch /opt/oracle/oradata/.d15-schema-ready
