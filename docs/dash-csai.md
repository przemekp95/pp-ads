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
- **#36.** HLS and DASH CSAI save the programme clock, session ID and mid-roll state in sessionStorage for the current tab outside lab mode. Reload during a mid-roll resumes the programme and consumes that opportunity. Seeking past the cue skips it. Rewinding does not reopen it. Storage can be disabled. SSAI retains its own timeline for pause and resume, and reload starts a new session. The HLS fixture checks recovery from a media failure on the programme clock.
- **#37.** Chromium exercises keyboard activation of the start button and ad link, hiding the link on pause, restoration on playback and rejection of scripted clicks. The player labels the ad separately and announces status changes. These checks cover a subset of keyboard and accessibility behavior.

The DASH sample has one clear representation. It cannot demonstrate quality or track switching, encrypted delivery, captions, audio description, arbitrary VAST providers or server-side DASH insertion. Physical devices, screen readers, full WCAG assessment and production billing are outside these tests.

## SSAI withdrawal and reload limits

Setting `PP_SSAI_IMMEDIATE_WITHDRAWAL=1` on Stream disables both assembly and verification of immutable SSAI sessions. Even a previously signed timeline receives HTTP 403 at verification. A player that cannot verify a session falls back to the clean programme. This setting cannot retract media already delivered to a player that has passed verification. When the current session expires, the player switches to clean content on the programme clock.

The API cannot recover a timeline by session ID. The browser does not persist signed SSAI tickets for reload. Reload therefore requires a new playback session and can create new ad opportunities. Restoring a previous session safely would require a server-side recovery mechanism.
