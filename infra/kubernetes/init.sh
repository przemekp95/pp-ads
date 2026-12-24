#!/bin/bash
set -euo pipefail
printf 'STREAM_PASS=%s\n' "$STREAM_PASS" |
  bash /container-entrypoint-initdb.d/bootstrap.txt |
  sqlplus -s -L / as sysdba >/dev/null
