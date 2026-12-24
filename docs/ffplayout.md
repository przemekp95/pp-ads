# PP Stream • local ffplayout rehearsal

Run from the checkout root on Ubuntu 26.04 x86-64 with Python 3, FFmpeg 8, bubblewrap with user namespaces, curl and GNU coreutils. Use only repository-generated media. No host installation or API account is needed.

```bash
set -e
bash scripts/media.sh
lab=$(mktemp -d)
curl -fLsS https://github.com/ffplayout/ffplayout/releases/download/v2.11.0/ffplayout-v2.11.0_server_x86_64-unknown-linux-gnu_ubuntu26.04.tar.gz -o "$lab/server.tgz"
echo "7d942fdcb1293b173db9e0360291c3bd858342fc0c5dedec06f8f9f1534ed5b7  $lab/server.tgz" | sha256sum -c -
tar -xzf "$lab/server.tgz" -C "$lab"
export FFPLAYOUT="$lab/ffplayout"
bash infra/ffplayout/test.sh
bash infra/ffplayout/run.sh "$lab/channel"
```

Open the file under `$lab/channel/public/live/stream.m3u8` with a local HLS player once three segments exist. Ctrl+C ends the foreground process. Use a fresh directory per run. Keep the temporary lab private and discard it after rehearsal. No PP service points to it.

The [Tunarr time slot](https://tunarr.com/configure/scheduling/time-slots/) concept inspired three fixed six-second slots. Tunarr is documentation only. Show Orbita, a scheduled PP house break and the resumed film from second six. ffplayout reads dated UTC JSON, loops it, encodes at 640×360/24 and publishes a rolling HLS window of up to fifteen two-second segments. The smoke test stops after 24 seconds, closes a local snapshot, checks program date/time and decodes 18 seconds to discriminate the backgrounds at seconds 2, 9 and 15. It allows initial clock alignment. The upstream channel listing creates the private SQLite schema and prints a usage error with exit 0 on this version. Expect channel 1, then a separate foreground run. A font fallback warning is possible.

## Dependency and limits

[Server 2.11.0](https://github.com/ffplayout/ffplayout/releases/tag/v2.11.0) was released on 7 December 2026. Use the [GPL-3.0 executable](https://github.com/ffplayout/ffplayout/blob/v2.11.0/LICENSE) separately, without embedding or redistribution. Recheck schema, dependencies, digest and GPL obligations before upgrades or distribution. [Playlist write advisory](https://github.com/ffplayout/ffplayout/security/advisories/GHSA-8pq8-47w2-7767) was patched in 2.9.0. This check does not cover every native library. The process has isolated networking, read-only media and no web server. The disposable SQLite database belongs exclusively to ffplayout.

The output has timestamps suitable for correlation. It carries a fixed creative and lacks verified SCTE-35 cues, personalized replacement, tracking and billing. Keep PP Ads decisions on the separate FAST path. Require splice alignment, cue validation, no-fill, duplicate and outage tests before connecting this output to SSAI. Live switching, failover and the 72-hour B1 gate remain open.
