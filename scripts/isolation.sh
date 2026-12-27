#!/bin/bash
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
test -f .local/db.env || { echo "Run npm run db first" >&2; exit 1; }

if [[ ! -e .local/stream.env ]]; then
  secret=$(openssl rand -hex 14)
  (set -C; printf 'STREAM_PASS=S%s\n' "$secret" > .local/stream.env)
fi
bootstrap=$(bash scripts/stream-bootstrap.sh < .local/stream.env)
if ! docker compose --env-file .local/db.env exec -T oracle sqlplus -s -L / as sysdba >/dev/null <<<"$bootstrap"
then
  echo "Oracle bootstrap failed. Check FREEPDB1 and PP_STREAM before retrying." >&2
  exit 1
fi

unset bootstrap DB_PASS STREAM_PASS
for migration in media-library ingest webhook publication-keys editorial delivery publication history; do
  {
    printf '%s\n' 'whenever sqlerror exit failure rollback' 'alter session set container=FREEPDB1;'
    cat "scripts/$migration.sql"
  } | docker compose --env-file .local/db.env exec -T oracle sqlplus -s -L / as sysdba
done
exec node --env-file=.local/db.env --env-file=.local/stream.env tests/isolation.mjs
