# Outbox diagnostics for the local demo

With Oracle and the split Ads API running, inspect
`curl -fsS http://127.0.0.1:4321/metrics | grep '^pp_outbox_'`.
The endpoint is loopback-only outside pods. Run
`bash infra/observability/verify.sh 4321` for two fresh scrapes through
the disposable Prometheus and Grafana stack. The dashboard compares current
Oracle depth by state, oldest overdue work in seconds and process counters.
`bash infra/observability/check-alerts.sh` tests alert onset and recovery with
synthetic series. No external notifications are configured.

* **PPOutboxOverdue** — check pending, retry and processing depth. The clock
  starts at next eligibility or an expired lease. Delay above 60 seconds
  exceeds the default 30-second lease twice. Restore the consumer, check
  ACK progress and watch the delay return to zero.
* **PPOutboxDead** — at least one event requires investigation. Inspect
  history under the authorized tenant, correct the cause and replay with an
  audited reason. Verify a single durable receipt and unchanged ledger.
* **PPOutboxSnapshotFailed** — Oracle depth is unknown. Check Ads health,
  pool pressure and schema. An unavailable scrape triggers PPAdsUnavailable.
  Escalate unresolved alerts to the Ads service owner.

The local thresholds require 30 seconds of persistence (two normal scrape
intervals). They are demo diagnostics, pending production SLO validation.
The failed batch counter covers thrown errors. Outcome counters include only
returned batches and reset on process restart. A retried or reclaimed event
can be counted again. Always reconcile billing against Oracle.

In a local proof run with Tempo enabled, the batch exporter reads the latest
nonempty or failed poll from the isolated Ads log, sends one independent
consumer span and checks the returned span. Search Tempo by the printed trace
ID. Batch work may cover many requests so this trace has no HTTP parent.
Only aggregate outcomes and timestamps accompany random span and trace IDs.
Do not export raw logs or identifiers.

## Local performance diagnostics

Compare the split loopback endpoints on ports 4321 (Ads) and 4322 (Stream).
The following thresholds are diagnostic assumptions for synthetic runs.
Escalate persistent pressure to the service owner before raising load.

* **PPAdsCheckoutSlow**, **PPAdsCampaignLockSlow**, **PPStreamFilmSlow** —
  a sample exceeds the local 150 ms campaign choice budget in the last
  minute for 30 s. Compare the corresponding duration histograms and error
  counters. Check pool exhaustion first, then competing campaign updates
  and catalog reads. Checkout includes connection setup. Lock timing covers
  the campaign lock and clock statement including the round trip, even on
  failure. Film timing includes waiting for a shared read.
* **PPStreamCacheChurn** — over 24 misses per minute on one process is
  twice the expected maximum for a single film with a five-second TTL.
  Check catalog errors and pool resets. In-flight reuse counts as a hit.
* **PPOutboxAging** — the oldest pending, retrying or processing event
  is over four 30 s leases old, measured from creation. Compare retries,
  due time and ACK progress before intervening. Dead events are separate.

* **PPAdsCommitSlow** — a commit took over 150 ms in the last minute and
  the condition persisted for 30 seconds. Check pp_ads_commit_errors_total,
  Oracle log file sync wait buckets and redo write warnings. Compare the
  same seconds with request timeouts and host I/O pressure. Commit time
  includes the client round trip. Keep synchronous durability enabled.
* **PPAdsReportFailed** — at least one refresh attempt failed in the
  last minute. Inspect pp_ads_report_refresh_seconds, the latest report
  revision and [recovery instructions](../../docs/async-report.md).
