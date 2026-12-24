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
if [[ ! -e .local/issuer.env ]]; then
  tmpIssuer=$(mktemp .local/issuer.XXXXXX)
  token=$(openssl rand -hex 32)
  printf 'ISSUER_KEY=%s\n' "$token" >"$tmpIssuer"
  ln "$tmpIssuer" .local/issuer.env
  rm -f "$tmpIssuer"
fi
if [[ ! -e .local/media.env ]]; then
  tmpMedia=$(mktemp .local/access.XXXXXX)
  trap 'rm -f "$tmpMedia"' EXIT
  for key in MEDIA_ADMIN_TOKEN MEDIA_OPERATOR_TOKEN MEDIA_EDITOR_TOKEN MEDIA_TECH_TOKEN MEDIA_LEGAL_TOKEN HOOK_A_KEY HOOK_B_KEY; do
    printf '%s=%s\n' "$key" "$(openssl rand -hex 32)" >>"$tmpMedia"
  done
  ln "$tmpMedia" .local/media.env
fi
