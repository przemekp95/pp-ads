# How PP Stream accounts for an ad break

[Run the local showcase](../README.md) to follow one synthetic ad from a playback request to an Oracle settlement. The same browser can play a film on demand or join a scheduled TV channel. Both paths use PP Ads for campaign decisions.

## Local services

The arrows point from a caller to the service it uses. The two database schemas share one disposable Oracle Free instance on port 1521.

```mermaid
flowchart TB
    Browser["Chromium"]
    TV["PP TV · 18921"]
    Stream["PP Stream · 4322"]
    Ads["PP Ads · 4321"]
    Hub["Media Hub · 18093"]
    Browser -->|Live HLS and guide| TV
    Browser -->|VOD and playback events| Stream
    Browser -->|Campaigns and reports| Ads
    TV -->|Breaks and confirmations| Stream
    Stream -->|Decisions and settlement| Ads
    Stream -.->|Import preview| Hub
    subgraph Oracle["Oracle Free"]
        Catalog[("PP_STREAM")]
        Ledger[("PP_DEMO")]
    end
    Stream -->|Media catalogue| Catalog
    Ads -->|Holds and settlements| Ledger
```

- [PP Stream](../apps/api/stream/session.ts) signs break requests. In client-side insertion (CSAI), the player switches between film and ad. In server-side insertion (SSAI), Stream assembles an HLS playlist for the session. The [DASH player](dash-fast.md) supports client-side ads. The automated fallback check simulates a failed break request so the film plays without an ad reservation.
- [PP TV](../infra/fast/server.mjs) uses a common programme clock and keeps a separate reservation for each viewer. It sends ad requests through the [Stream proxy](../apps/api/stream/ads-client.ts). Two viewers can join the same programme without sharing a charge.
- [PP Ads](../apps/api/ads/decisions.ts) owns campaign eligibility, reservations and settlement. The browser uses HTTP. Only the backend opens Oracle connections for application traffic.
- [Media Hub](hub.md) runs on Java 17 and Spring Boot. The [preview client](../apps/api/media/hub.ts) compares mappings for two synthetic provider profiles. Preview runs separately from playback and cannot publish a title.

## A lost confirmation response

The diagram follows one filled slot in the HLS test. The browser deliberately discards the first response after Ads has recorded the charge. The retry carries the same signed occurrence.

```mermaid
sequenceDiagram
    participant P as Player
    participant S as Stream
    participant A as Ads
    participant D as Oracle
    P->>S: Request HLS session
    S->>A: Signed break
    A->>D: Reserve budget
    A-->>S: Fill decision
    S-->>P: Playlist with ad
    P->>S: Confirm first ad frame
    S->>A: Forward confirmation
    A->>D: Commit settlement
    A-->>S: Recorded
    S--xP: Response discarded
    P->>S: Retry same occurrence
    S->>A: Forward retry
    A->>D: Check existing settlement
    A-->>S: Already recorded
    S-->>P: Duplicate acknowledged
```

A playlist request alone does not count as playback. The [player](../apps/admin/stream/Playback.tsx) retries a lost acknowledgement. A reservation that the player releases before the first frame costs zero. Frame reports are client signals and do not independently establish that a person watched the ad.

## How to verify the result

1. Follow the [HLS test](../tests/ness-hls.mjs) through a lost response and a separate Ads outage. A failed ad decision must still allow the film to play.
2. Look for **Panel = REST = Oracle** in the terminal. The [report check](../tests/ness-report.mjs) compares the browser view and REST output with an independent read of reservations and settlements. [Reconciliation notes](ness-report.md) explain the checkpoints before additional TV and manual plays.
3. The [campaign test](../tests/demo-campaign.mjs) adds a separate CSAI campaign, checks the first frame against the Oracle settlement and verifies the daily CSV digest and HMAC. Its expected debit is 20,000 micro-PLN (0.02 PLN). Earlier campaign totals are separate checkpoints.
4. Read the [monitor](../scripts/showcase-monitor.mjs) output for service availability. HTTP counters include retries. Use the ledger to count charged plays.

The showcase uses synthetic media and simulated amounts. Restarting Ads leaves Oracle running. This exercise does not test database disaster recovery, real partner access or payment processing.
