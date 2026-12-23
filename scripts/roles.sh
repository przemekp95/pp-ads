#!/bin/bash
set -euo pipefail
umask 077
mkdir -p .local
if [[ ! -e .local/roles.env ]]; then
  tmp=$(mktemp .local/roles.XXXXXX)
  trap 'rm -f "$tmp"' EXIT
  for role in AUTHOR REVIEWER; do
    token=$(openssl rand -hex 32)
    printf '%s_TOKEN=%s\n' "$role" "$token" >>"$tmp"
  done
  ln "$tmp" .local/roles.env
fi
