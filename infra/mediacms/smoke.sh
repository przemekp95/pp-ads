#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
sha256sum --check --strict .local/media/SHA256SUMS
cd infra/mediacms
CMS_ADMIN=$(openssl rand -hex 32)
CMS_DB=$(openssl rand -hex 32)
project="pp-stream-cms-$(openssl rand -hex 6)"
export CMS_ADMIN CMS_DB
compose() { docker compose -p "$project" -f compose.yaml "$@"; }
compose config -q
trap 'compose down --volumes' EXIT
compose up --pull never -d
for attempt in {1..100}; do
  if curl --noproxy '*' -fs --max-time 2 http://10.231.115.5/api/v1/media >/dev/null; then
    node adapter.mjs
    exit 0
  fi
  sleep 2
done
compose ps -a
echo 'MediaCMS readiness timeout' >&2
exit 1
