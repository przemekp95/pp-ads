# Sourced only by scripts/ness.sh with its own disposable Ads process.
stop "$ads"; ads=
node infra/fast/recovery.mjs "$dir/tv-playing" & recovery=$!
for _ in {1..18}; do
  [[ -f $dir/tv-playing ]] && break
  kill -0 "$recovery" || break
  sleep 1
done
start_ads
wait "$recovery"
recovery=
clean_node tests/ness-report.mjs 14
