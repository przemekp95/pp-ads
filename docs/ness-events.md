# Ness walkthrough — from an impression to an audited event

Run locally with synthetic media, disposable Oracle Free, Docker and Chromium. Use the same Node and Java versions as the Ness demo. Keep the existing stable demo checkout separate.

1. Run `npm run build && node tests/events-oracle.mjs`. Watch two consumers split a batch. Lose an ACK after the consumer commits its receipt. A new lease rejects the old owner and the next attempt finds the same receipt. A due retry must run ahead of newer arrivals even with a batch size of one.
2. In PP Ads campaigns, open **Przetwarzanie zdarzeń** and filter for **dead**. Inspect the history and attempt count. The browser test creates a failed item in an isolated database. Only a reviewer can supply a reason and replay the current dead transition. Two requests targeting that transition must yield one success and one conflict. Replay keeps history and resets the attempt budget. Never enter private data in a reason.
3. Run `PP_FAST=1 PP_MEASURE=1 PP_TEMPO=1 bash scripts/ness.sh` on free local ports. In the ledger proof the consumer pauses while the API reserves, releases and confirms. The client discards a response and retries after restart. Check one debit of 20,000 micro-PLN and eight distinct receipts after recovery. A 30,000 budget cannot fund another 20,000 impression. Compare the panel, REST and Oracle. In the playback proof distinguish first frame from completion, including pre-, mid- and post-roll. See [monitoring](../infra/observability/outbox.md) and [AWS design](ness-aws.md).
4. Inspect the batch span in Tempo and depth in Grafana. Run `bash infra/observability/check-alerts.sh` to exercise alert onset and recovery against synthetic series. No notifications leave the lab.

## Design and evidence limits

ORGON at be8f5252c97ce65bdf5c09d243f5cabe9184bd58 informed the bounded claim, idle wait, stale recovery and failed-message tests. We reviewed OutboxMessageRepository, OutboxConsumeCommand and their repository and production consumer tests. Here Oracle locks fetched rows with SKIP LOCKED. The local Oracle worker projects new and retried events under the fetched row locks in one transaction. It retains existing receipts and records each attempt. A failed projection rolls back before retrying individual rows. A fresh token fences each claim that outlives its transaction. The default lease is 30 seconds. Five failed attempts lead to dead status. Retry uses exponential delay with jitter. No broker is required.

The Oracle transaction writes AdReserved, AdImpressionConfirmed, AdReservationExpired, SettlementRecorded, CampaignPaused or CampaignBudgetExhausted with the corresponding state change. AdCompleted follows a signed player notification for a spent impression. A missing completion cannot be inferred from a debit. The asynchronous effect is an audit projection keyed by event ID. Delivery is at least once. External consumers would need their own idempotency guarantees. A paused consumer does not block the ledger. An unavailable outbox table can fail the business transaction.

The local two-worker burst uses 240 synthetic events and batches of 12. It checks unique receipts and final states, not sustainable viewer capacity. A small fixture used a full table scan for the first page. Recheck plans, retention, backlog growth and shared pool pressure under #62 before extrapolation. Tenant checks use local sessions, synthetic firms and application queries. There is no claim of Oracle row-level security or production identity certification.

## Upgrade safety

Stop all old writers. Take and verify a restorable database snapshot. Run one migrator before starting replicas. The old table remains as AD_OUTBOX_V0. Verify every legacy reserved ID has a matching AdReserved event before resuming writes. Oracle DDL commits implicitly. Rehearse rollback offline with the matching database and application versions, reconcile post-snapshot writes before reopening and never point the old application at the new schema. Snapshot restoration and online migration are outside this demo proof.

## Local acceptance sample

- 240 events drained in 273 ms. The updated test measures one and 24 rows before the burst, reaching 271 done rows before the poison-row check. See [active worker results](settlement-ramp.md#active-event-workers-on-oracle-free-62). The first 20-item page serialized to 2,443 bytes before the role flag.
- Playback snapshot had 8 reserves, 7 confirmed impressions, 7 completions, 8 settlements, one pause and one budget exhaustion. Every count matched completed processing and receipts. The separate migration and expiry test covered AdReservationExpired.
- Prometheus reported Ads down while Stream and Hub stayed up. The alert cleared on recovery. Tempo verified a seven-span trace and a separate one-span worker trace. This is batch visibility, not an end-to-end span per message.
- The independent ledger exercise recovered eight receipts and one debit after a consumer pause. The two-firm API check denied cross-company replay and invalidated the revoked session. No live advertiser information was used.

## Paging

Pass the last row as `after` on subsequent requests. Use URL-encoded `created:id` for the event list and the decimal sequence for history. Keep status fixed while paging. The cursor is exclusive. A new request rechecks tenant access and current status. The API still accepts legacy offsets separately.
