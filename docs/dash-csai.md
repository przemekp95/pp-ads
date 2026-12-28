# Local AVOD playback checks (#35–37)

The current `#dash` route adds client-side ad insertion to the static MPD described in [the original DASH rehearsal](dash-fast.md). The earlier description of ad-free playback applies to the transport smoke test. A normal local session can reserve impressions. Use only synthetic media, local campaigns and test balances.

## Chromium with simulated decisions

Use the repository's pinned dependencies and Playwright Chromium. From the repository root, prepare the synthetic clips and build into a private directory. These tests run without Oracle.

```sh
npm run media
node_modules/.bin/vite build apps/admin --outDir ../../.local/dash-web --emptyOutDir
node --import tsx tests/dash-player.mjs
node --import tsx tests/csai-browser.mjs dash
node --import tsx --test tests/csai.test.ts tests/ssai.test.ts tests/ssai-completion.test.ts
```

The DASH fixture bundles the component in memory. The second browser command uses the private build for HLS CSAI and SSAI. Its `dash` argument selects the build directory. Run the separate navigation check against an existing local PP Stream instance.

```sh
DASH_BASE=http://127.0.0.1:4322/#hls node tests/dash.mjs
```

It injects a 503 at break issuance to keep the rehearsal balance unchanged. It checks the HLS → DASH → HLS links, decoded video, duration and at least three distinct MP4 fragment URLs.

## Real local Ads and Stream

Only run the following integration check with permission for a disposable database, following the host's current Oracle admission and shared RAM reservation procedure. Keep persistent databases on disk. This fixture uses dynamic loopback ports, local test credentials, a disposable Oracle instance and a separate build.

```sh
node_modules/.bin/vite build apps/admin --outDir ../../.local/csai-web --emptyOutDir
node --import tsx tests/csai-oracle.mjs 1 dash
```

For one uninterrupted session at 4× the test requires three different spent occurrences, 60,000 synthetic micros in total and 18 accepted events matching the browser IDs. Each placement must have a decision, VAST, media, first frame, start, three quartiles and completion. The test pauses the three running campaigns and verifies the returned IDs, incremented versions and paused states before requesting 20 more decisions over HTTP. Each uses a fresh session to avoid the frequency cap. The pre-, mid- and post-roll counts are 7, 7 and 6. Every response and persisted choice must report no fill. No corresponding hold or AdReserved outbox event may exist. The printed private directory contains timeline.json, ledger.json and, after these checks pass, paused.json with the probe identifiers. The probes cover new requests after acknowledgement. They do not measure races with in-flight requests.

## Scope of the evidence

- **#35.** RxPlayer decodes the 90-second silent VP9 programme. VMAP places breaks before playback, at 45 seconds and at the end. The spot is a separate ten-second WebM selected through the local VAST profile. Playback receipts depend on video frames. An unavailable ad allows the programme to continue. The fixture checks recovery at a later opportunity.
- **#36.** HLS and DASH CSAI save the programme clock, session ID and mid-roll state in sessionStorage for the current tab outside lab mode. Reload during a mid-roll resumes the programme and consumes that opportunity. Seeking past the cue skips it. Rewinding does not reopen it. Storage can be disabled. SSAI can recover the same unexpired local timeline after a same-tab reload. The HLS fixture checks recovery from a media failure on the programme clock.
- **#37.** Chromium exercises keyboard activation of the start button and ad link, hiding the link on pause, restoration on playback and rejection of scripted clicks. The player labels the ad separately and announces status changes. These checks cover a subset of keyboard and accessibility behavior.

The DASH sample has one clear representation. It cannot demonstrate quality or track switching, encrypted delivery, captions, audio description, arbitrary VAST providers or server-side DASH insertion. Physical devices, screen readers, full WCAG assessment and production billing are outside these tests.

## SSAI withdrawal and reload limits

Setting `PP_SSAI_IMMEDIATE_WITHDRAWAL=1` on Stream disables assembly, restoration and verification of immutable SSAI sessions. Even a previously signed timeline receives HTTP 403 at verification. A player that cannot verify a session falls back to the clean programme. This setting cannot retract media already delivered to a player that has passed verification. When the current session expires, the player switches to clean content on the programme clock.

The local `#hls` player opts in to recovery with `X-PP-Resume: 1` on assembly. A single Stream process keeps at most 128 signed timelines of up to 16 KiB serialized each. The entry expires at the earliest break deadline, with a maximum of 152 seconds from assembly and 120 seconds for a clean timeline. Reload does not extend an ad hold. No session recovery is enabled in the lab.

On a normal page hide, the tab records only its session ID, single-use nonce, two playback clocks and the end of the furthest started break. The browser also needs a session cookie scoped to the Stream API (HttpOnly, SameSite Strict). Neither browser storage nor the cookie holds a signed playlist or spending ticket. After reload, pressing Play posts the ID and nonce to `/api/v1/stream/restore` under the local Host and Origin checks. A successful exchange rotates the nonce, returns the original timeline and still requires signature verification. Concurrent use of one nonce succeeds at most once. A missing cookie, stale nonce, unavailable process, full cache, failed verification or expiry selects the clean programme at the saved programme position. A fresh visit, disabled storage or a browser crash without page hide cannot guarantee recovery.

Stream records the end of a started break when the matching signed first-frame request reaches the proxy, before waiting for Ads. This conservative playback boundary has no billing authority. The player independently records the boundary and resumes past started breaks. Rewinding across a started mid-roll plays earlier programme material from the clean HLS and can return to the original post-roll if still pending and valid. The manifest stays immutable. Confirmation uses a keepalive request and retries the same evidence once using normal fetch if rejected. Browser termination or a lost network can still prevent delivery. The player never fabricates a replacement first frame or a completion for interrupted playback.

After `npm run media`, run the local checks below. The browser fixture launches a real Stream server on ephemeral loopback, uses Chromium and FFmpeg, and simulates Ads. It checks frame times, decisions, duplicate restore requests, withdrawal, lost browser binding, expiry and rewind. The test does not prove durable Oracle settlement, cross-process failover or behavior on physical devices.

```sh
node --import tsx --test tests/ssai-restore.test.ts
node --import tsx tests/ssai-restore.mjs
node --import tsx tests/ssai-browser.mjs
```
