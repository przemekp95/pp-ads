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
The write transaction updates a campaign revision. A [background worker](../apps/api/ads/reporting.ts) normally checks every two seconds. Local adaptive mode waits up to 30 seconds after a costly refresh. An older revision is stale. Before the first hold, an existing campaign with no signal or holds returns a verified zero. A missing projection with activity is pending. Only a fresh projection with zero discrepancies qualifies as reconciled. The worker interval is no upper bound on reporting latency.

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

## Broadcast and integrations • local extension after v0.1.0-ness-demo

Start with the [standard local prerequisites](ness.md). Run the checks sequentially because Hub tests and Ness share port 18093. Allow the private Oracle rehearsal to finish before joining manually. All media and monetary amounts are synthetic.

```bash
npm ci
npm run media
npm --prefix infra/fast ci --ignore-scripts
npm --prefix infra/fast audit
node --test infra/fast/channel.test.mjs infra/mediacms/adapter.test.mjs
./.codex/verify
PP_FAST=1 bash scripts/ness.sh --show
```

Open [PP TV](http://127.0.0.1:18921/) in two tabs and click Watch live. Each player gets its own session header. Show the common programme position, guide and the return to programme after a break. Stop with Ctrl+C. To use the original walkthrough leave PP_FAST unset.

**What to say.** “PP Stream provides the cleared Orbita source. Eyevinn moves a single HLS window even when nobody watches. Each viewer joins that window independently. The server asks PP Stream for a signed break and forwards it to PP Ads through the Stream API. Only a selected creative matching our prepared source byte for byte can replace five two-second slots. A request for a playlist or a prefetched segment does not trigger a debit. The browser reports a presented frame, and the same reservation is used on retry.”

**What to inspect.** The automated run compares segment numbers within one segment, checks both receipts and explicitly repeats each confirmation. The first reconciliation after the standard outage test has three mid-rolls. After both FAST viewers the panel, independent REST client and Oracle must agree on five mid-rolls and 100000 synthetic micro-PLN. The other campaigns are unchanged. /guide follows the live edge. The on-screen guide follows buffered playback. The schedule divides a 90-second loop into three chapters with a ten-second replacement window at the end of each. One decision is shared across playlist reloads for a given break and viewer. The next break gets a fresh decision in the same session, so frequency caps still apply. The recovery test starts another viewer while Ads is down. Programme segments play, Ads returns and a subsequent break in that player should bring the mid-roll count to six. Confirmations are local browser evidence, not proof against a hostile viewer.

**Separate demonstrations.** Show [RxPlayer DASH](dash-fast.md), [Spring Boot with WireMock](hub-fast.md) and [ffplayout](ffplayout.md). Explain why retrying a failed withdrawal must not allow an older publish event to win. WireMock is a simulator. The [MediaCMS rehearsal](mediacms.md) passed a local upload and metadata read-back on the pinned image. This covers the API boundary only. The original tagged recording predates these additions.

**Decision record.** [Eyevinn Channel Engine](https://github.com/Eyevinn/channel-engine) 5.2.0, Apache-2.0, supports Node 24 and muxed HLS TS. The [published package](https://www.npmjs.com/package/eyevinn-channel-engine) showed registry activity in November 2026. Keep it in an optional local npm profile. Its public manifest API is sufficient so the upstream listener stays disabled. Bind only loopback, use fixed local destinations and never expose the upstream control plane. Pin hls-vodtolive 4.1.10 because 4.2.0 removed the utils.js import used by this engine. Override hls-truncate's node-fetch to 2.7.0 to address the [redirect header advisory](https://github.com/advisories/GHSA-r683-j2x4-v87g). Re-run audit and playback on lock changes. A clean advisory result is not a full security review. Keep the synthetic TS encoding aligned at 24 fps and 48 frames per GOP. No live ingest, cue-driven SCTE-35, redundant playout, 72-hour evidence, commercial rights enforcement or production sign-off is implied.
