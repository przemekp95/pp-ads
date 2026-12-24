# PP Ads & PP Stream | Engineering interview

**Scope.** This is a private engineering demonstration using synthetic assets and Oracle Free. No money changes hands. The live walkthrough exercises a local process deployment. Kubernetes, federation and endurance tests have separate evidence.

## What runs where

```mermaid
flowchart TB
    Viewer["Chromium · CSAI player and HLS player"]
    Editor["Campaign operator"]
    Check["REST verification client"]
    subgraph Stream["PP Stream · Node · 4322"]
        Sessions["Playback session and signed breaks"]
        Pack["FFmpeg · HLS assembly"]
        Import["Manifest validation"]
        Sessions --> Pack
    end
    subgraph Ads["PP Ads · NestJS · 4321"]
        Select["Campaign rules and holds"]
        Settle["Confirm or release"]
        Report["Report worker and API"]
    end
    Hub["Media Integration Hub · Spring Boot · 18093"]
    subgraph DB["Oracle Free · one instance"]
        Catalog[("PP_STREAM · media")]
        Ledger[("PP_DEMO · campaigns, holds and settlements")]
        Read[("PP_DEMO · report snapshots")]
    end
    Viewer -->|session| Sessions
    Pack -->|playlist and segments| Viewer
    Sessions -->|decision and spot| Select
    Editor --> Select
    Check --> Report
    Select --> Ledger
    Settle --> Ledger
    Ledger -->|revision and ledger rows| Report
    Report --> Read
    Import -->|preview A or B| Hub
    Import --> Catalog
```

Arrows show selected dependencies. The [Stream controller](../apps/api/stream/session.ts) requests ad decisions for HLS. The [Ads controller](../apps/api/ads/decisions.ts) terminates settlement requests. The [Hub comparison](../apps/api/media/hub.ts) runs separately from playback. It checks the mapping against a local implementation. A preview never publishes a title. The Hub has no Oracle credentials in this scenario.

## Six-minute walkthrough

Prepare the machine using the [repository requirements](../README.md) and [local setup](ness.md). Use Node from .nvmrc, pinned npm, JDK 17, Maven 3.9, Chromium, FFmpeg and the local Oracle image. Leave ports 1521, 4321, 4322 and 18093 free. Run from the repository root in a disposable checkout.

```sh
npm ci
npm run media
./.codex/check quick
./.codex/verify
bash scripts/ness.sh --show
```

Wait for the final Open message. Keep environment files, browser headers, signed payloads and private logs off the projector. The automated test changes balances before the interactive session. Stop with Ctrl+C. Omit --show for an unattended run with cleanup.

| Time | Show | Explain |
| --- | --- | --- |
| 0–1 min | Service health on 4321 and 4322 at /api/health, then the Hub contract checks | One repository, three processes. Ads owns the write transaction. Stream can still serve content during an Ads outage. |
| 1–3 min | [CSAI](http://127.0.0.1:4322/#lab) with a lost response | The player switches elements for pre-, mid- and post-roll. Replay the same occurrence and check the duplicate result. |
| 3–4 min | [HLS](http://127.0.0.1:4322/#lab-hls) with the Lab segment counter | One timeline. Six film segments plus five per filled break give 21 segments. Watch the transitions at 0, 16 and 32 seconds. |
| 4–5 min | Outage assertions from the automated run | A new HLS session gets six film segments when Ads is down. In a separate CSAI run the mid-roll is skipped and the post-roll returns. |
| 5–6 min | Reconciliation before manual plays | Use [the reviewer panel and independent client](ness-report.md). Compare the occurrence count, debit in micro-PLN and discrepancies. Twelve debits at 20,000 micro-PLN each give PLN 0.24. A release costs zero. |

## Rehearsal questions

**A response is lost just after commit. What happens on retry?**
The occurrence identifies the operation. [Settlement](../apps/api/ads/ledger.ts) locks the campaign, checks the hold, updates it and inserts one settlement in the transaction. The occurrence is the settlement primary key. Ads commits before reading the receipt. Repeating the same final state returns a duplicate result. A conflicting transition fails. This gives one durable debit despite repeated delivery. A new occurrence would be a different operation.

**Why keep the campaign lock?**
Two decisions can otherwise consume the same remaining budget. The [database clock](../apps/api/ads/clock.ts) is read after lock acquisition so a wait cannot extend a hold. A popular campaign can serialize writers. More application replicas cannot remove that contention. Compare lock waits with redo write and commit waits before changing the design.

**Why can the report lag?**
The write transaction updates a campaign revision. A [background worker](../apps/api/ads/reporting.ts) attempts a refresh every two seconds. An older revision is stale. Before the first hold, an existing campaign with no signal or holds returns a verified zero. A missing projection with activity is pending. Only a fresh projection with zero discrepancies qualifies as reconciled. The worker interval is no upper bound on reporting latency.

**Does a downloaded segment count as an impression?**
No. The browser reports a rendered frame inside the break. This distinguishes buffering from playback. A signed break authenticates the context, but a modified client can still lie about viewing. The demo has no independent fraud measurement.

**What breaks when Stream scales out?**
The [packager](../apps/api/stream/hls.ts) keeps segments in process memory. A segment request routed to another pod can miss. Before a multi-replica video rollout, publish immutable segments to a shared origin before exposing a playlist. Test cross-pod reads and pod termination during playback. A decision load test does not cover this path.

**What do the load numbers establish?**
A k6 cycle requests a context, a decision and a release. Report the offered rate, completed cycles, omissions, errors, p95, p99 and maximum separately. One slow outlier can exceed the 400 ms limit even when p95 passes. Compare [the baseline](io-isolation.md) and [the failed reruns](ness-load.md). The single NVMe remains shared. Never convert cycles per second into concurrent viewers.

**What would you block before release?**
A wrong debit, missing authorization, loss of a segment on failover, or a failed latency gate warrants investigation. The 72-hour test, external integration acceptance, financial close and operational approvals remain separate requirements. Local AWS tests and the Okta contract do not establish deployment or real provider acceptance.

### Live inspection

Switch the Lab to EN during playback. Expand the VAST XML panel to show a separate demo template with identifiers and destinations removed. In SSAI, open Session manifest after playback starts. Compare the actual segment order and discontinuities against the first-frame events. Segment paths are replaced with ordinal labels. A reservation, a charge and an acknowledged duplicate have different ledger effects.
