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
