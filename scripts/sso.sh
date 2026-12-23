#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
mkdir -p .local
[[ ${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')} == unix://* ]] || exit 1
name=pp-ads-keycloak
owner="$(pwd -P)"
if docker container inspect "$name" >/dev/null 2>&1; then
  [[ $(docker inspect --format '{{index .Config.Labels "pp.sso"}}' "$name") == "$owner" ]] || exit 1
  case "${1:-start}" in
    stop) docker stop "$name"; exit ;;
    start) test -s .local/sso.env && docker start "$name" || exit 1 ;;
    *) exit 2 ;;
  esac
else
  [[ ${1:-start} == start ]] || exit 2
  trap 'rm -f .local/pp-ads-realm.json' EXIT
  node infra/keycloak/realm.mjs
  docker create --pull=never --label "pp.sso=$owner" --name "$name" \
    -p 127.0.0.1:18080:8080 quay.io/keycloak/keycloak:26.7.0 \
    start-dev --hostname=http://127.0.0.1:18080 --import-realm
  tar -C .local --transform="s,^,data/import/," --owner=1000 --mode=600 -cf - pp-ads-realm.json | docker cp -a - "$name":/opt/keycloak/
  docker start "$name"
fi
for ((i=0;i<120;i++)); do
  if curl --noproxy '*' -fs --max-time 2 http://127.0.0.1:18080/realms/pp-ads/.well-known/openid-configuration >/dev/null; then
    docker exec -u 0 "$name" rm -f /opt/keycloak/data/import/pp-ads-realm.json
    exit 0
  fi
  [[ $(docker inspect -f '{{.State.Running}}' "$name") == true ]] || break
  sleep 1
done
echo 'Keycloak unavailable' >&2
exit 1
