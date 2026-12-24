# Google IMA in PP Ads Lab

Use a fresh Chromium context on a local proof environment with only synthetic media. The standard CSAI and SSAI paths stay independent of Google. Open [Lab](http://127.0.0.1:4322/#lab-ima), choose EN and start one of two online tests. Both contact Google and expose ordinary connection and browser metadata. Use the offline modes if that is inappropriate.

## Two inputs, separate claims

- **PP Ads VAST** requests a real signed v1 pre-roll from PP Ads through Stream. The browser checks that the returned creative matches the local synthetic reference byte for byte. It combines the redacted PP Ads Inline template with a short-lived blob URL in a sandboxed frame using IMA's `adsResponse`. Only the sanitized template, language and synthetic spot cross the frame boundary. No signed context or Oracle credential is passed to the SDK. The Impression URI is an inert data pixel. The parent records SDK events and confirms the existing reservation once when both STARTED and IMPRESSION arrive. These events are SDK signals, not independent first-frame measurements. Watch the quartiles and completion, then the return to Orbita. SDK failure before confirmation releases the hold if known. Server expiry covers lost decision replies.
- **GAM · test redirect error** uses the official [Single Redirect Broken sample](https://developers.google.com/interactive-media-ads/docs/sdks/html5/client-side/tags) via `adTagUrl`. The expected outcome is SDK error 303 followed by Orbita. The test never starts a Google creative, opens a PP reservation or sends a confirmation. It exercises a Google sample endpoint only. No publisher account, inventory, yield, successful Google fill, GAM API, reporting or billing has been validated.

The [SDK integration guide](https://developers.google.com/interactive-media-ads/docs/sdks/html5/client-side/get-started) describes the display container, loader, request and manager. The [request reference](https://developers.google.com/interactive-media-ads/docs/sdks/html5/client-side/reference/class/google.ima.AdsRequest) describes an inline VAST 2.0 response. Playback of this specific PP 4.3 subset is an interoperability observation only. The remote Google loader is unpinned and the test depends on network access, browser policy and the continued availability of the sample. Recheck [Google API terms](https://developers.google.com/terms), the applicable publisher agreement and [EU user consent policy](https://www.google.com/about/company/user-consent-policy/) before any wider use. A local Start button does not implement a consent management platform. Production remains blocked. A separately authorized GAM environment would still require access checks, test inventory and targeting, delivery diagnostics, consent testing and reconciliation against publisher reports.

## Reproduce

After starting the local proof services and seeding the synthetic Demo pre-roll with the same spot as Stream, run the following in a disposable session. Run after fixed-count Ness assertions. Each successful online test adds one synthetic debit of 20,000 micros. Do not mix this with concurrent campaign traffic.

```sh
node tests/ima.mjs
IMA_ONLINE=1 IMA_LEDGER=1 IMA_DROP=1 IMA_RECORD=1 node --env-file="$proof_dir/ads.env" tests/ima.mjs
```

The first command blocks the loader in Playwright and verifies content playback with no confirmation. The second additionally checks the full SDK timeline, deliberately discards one successful confirmation response, verifies a duplicate receipt and checks the Oracle delta and REST audit. Omit IMA_DROP for the ordinary one-request path. IMA_RECORD writes a local video under .local/ima-record. Keep environment files and raw network logs private.

## Local evidence

Two Chromium runs against local PP Ads, PP Stream and Oracle Free used the same synthetic English spot. The Hub was offline for this independent test. Each run blocked the loader first, observed film playback without a confirmation, then played the PP spot with the real SDK. Both recorded impression, start, all three quartiles and completion. Two confirmation attempts after one deliberately lost response produced one new debit per run. Distinct Oracle occurrences and the fresh reviewer REST audit agreed at 0, 1 and 2 impressions and 0, 20,000 and 40,000 micros across the two runs. The recording shows the second run. The separate GAM test produced error 303 and resumed the film without another confirmation. The browser test checks actual playback progress. This is a local integration result only.
