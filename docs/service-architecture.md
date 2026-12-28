# PP Ads and PP Stream service architecture

Local deployment with synthetic media and Oracle Free. No real payments.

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
