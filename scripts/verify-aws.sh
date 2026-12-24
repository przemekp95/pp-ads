#!/usr/bin/env bash
# Dependency installation is separate. Tests never inherit AWS profiles.
set -euo pipefail
cd "$(dirname "$0")/../infra/cdk"
bin=$(command -v node)
case ${1:-} in
  --isolated)
    exec bwrap --unshare-net --die-with-parent --ro-bind / / --tmpfs /tmp --dev /dev --proc /proc \
      --clearenv --setenv HOME /nonexistent "$bin" --test synth.test.mjs s3.test.mjs ;;
  "") exec env -i HOME=/nonexistent PATH="$PATH" npm_config_offline=true npm_config_update_notifier=false npm test ;;
  *) exit 2 ;;
esac
