#!/bin/bash
set -eu
umask 077
mkdir -p .local
if [ ! -e .local/db.env ]; then
  printf 'DB_PASS=P%s\n' "$(openssl rand -hex 14)" > .local/db.env
fi
docker compose --env-file .local/db.env up -d --wait --wait-timeout 200
