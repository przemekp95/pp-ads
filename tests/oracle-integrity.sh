#!/usr/bin/env bash
# Synthetic bytes only. No Docker daemon, database, gate or password.
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
dir=$(mktemp -d)
trap 'rm -rf -- "$dir"' EXIT
source scripts/oracle-integrity.sh

# Model the two private filesystems. Run the exact shell snippets locally
# after substituting only their fixed drill path.
docker() {
  [[ $1 == exec ]] || return 90
  shift
  if [[ $1 == -i ]]; then shift; fi
  local id=$1
  shift
  [[ $id == source || $id == target ]] || return 91
  if [[ $1 == cat ]]; then
    [[ $2 == /opt/oracle/oradata/drill/drill.dmp ]] || return 92
    case "$fault" in
      transfer) cat "$dir/changed";;
      read-error) cat "$dir/$id"; return 1;;
      *) cat "$dir/$id";;
    esac
    return
  fi
  [[ $1 == sh && $2 == -c ]] || return 93
  local script=${3//\/opt\/oracle\/oradata\/drill\/drill.dmp/.\/$id}
  if [[ $id == target && $script == *sha256sum* ]]; then
    case "$fault" in
      target) cp "$dir/changed" "$dir/target";;
      unavailable) return 127;;
      malformed) printf 'not-a-checksum\n'; return;;
    esac
  fi
  [[ $script != 'cat > '* ]] || printf 'copied\n' >>"$dir/copies"
  (cd "$dir" && sh -c "$script")
}
pump() {
  [[ $1 == target && $2 == impdp ]] || return 94
  printf 'import\n' >>"$dir/imports"
}
for fault in none empty transfer read-error staged target unavailable malformed; do
  printf 'PP\x00fixture\n' >"$dir/source"
  printf 'PQ\x00fixture\n' >"$dir/changed"
  if [[ $fault == empty ]]; then : >"$dir/source"; fi
  : >"$dir/imports"
  : >"$dir/copies"
  : >"$dir/exports"
  status=0
  (
    digest=$(drill_export source "$dir/staged") || exit 1
    printf 'export\n' >>"$dir/exports"
    if [[ $fault == staged ]]; then cp "$dir/changed" "$dir/staged"; fi
    drill_import target "$dir/staged" "$digest"
  ) || status=$?
  case "$fault" in
    empty|transfer|read-error) [[ ! -s $dir/exports && ! -s $dir/copies ]];;
    staged) [[ -s $dir/exports && ! -s $dir/copies ]];;
    *) [[ -s $dir/exports && -s $dir/copies ]];;
  esac
  if [[ $fault == none ]]; then
    [[ $status == 0 && $(cat "$dir/imports") == import ]]
    cmp "$dir/source" "$dir/target"
  else
    [[ $status != 0 && ! -s $dir/imports ]]
  fi
  printf 'fixture=%s ok\n' "$fault"
done
