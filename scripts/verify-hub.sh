#!/usr/bin/env bash
set -euo pipefail
maven=$(command -v mvn || true)
if [[ -z "$maven" ]]; then
  paths=("$HOME"/.m2/wrapper/dists/apache-maven-3.9.14-bin/*/apache-maven-3.9.14/bin/mvn)
  maven=${paths[0]}
fi
[[ -x "$maven" ]] || { echo "Install Maven 3.9.x and JDK 17" >&2; exit 1; }
node tests/hub-fixtures.mjs
"$maven" -B -ntp -f apps/hub/pom.xml clean verify
node --test tests/hub-live.mjs
