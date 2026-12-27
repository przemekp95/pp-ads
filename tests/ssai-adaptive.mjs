import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as hls from "../apps/api/stream/hls.ts";
const read = (url) => hls.getSegment(url.split("/").at(-1)).toString();
const variants = (text) =>
  text
    .split("\n")
    .filter((line) => line.startsWith("/cmaf/"))
    .map(read);
const chunks = (text) =>
  text.split("\n").filter((line) => line.startsWith("/hls/"));
test("adaptive HLS shares choices and time boundaries across two fMP4 renditions", async () => {
  const film = variants(await hls.createHlsFilm());
  const spot = await readFile(".local/media/spot.webm");
  const ads = variants(await hls.createHlsSpot(spot));
  assert.equal(film.length, 2);
  assert.equal(ads.length, 2);
  const result = await hls.createAdaptiveHls({
    pre: spot,
    mid: spot,
    post: spot,
  });
  assert.deepEqual(result.breaks, [
    { position: "pre", start: 0, end: 10 },
    { position: "mid", start: 16, end: 26 },
    { position: "post", start: 32, end: 42 },
  ]);
  for (const [i, text] of variants(result.playlist).entries()) {
    assert.equal(text.match(/#EXT-X-DISCONTINUITY/g).length, 4);
    assert.equal(text.match(/#EXT-X-MAP:/g).length, 5);
    const a = chunks(ads[i]),
      f = chunks(film[i]);
    assert.deepEqual(chunks(text), [
      ...a,
      ...f.slice(0, 3),
      ...a,
      ...f.slice(3),
      ...a,
    ]);
  }
});

import { execFileSync } from "node:child_process";
const bytes = (url) => hls.getSegment(url.split("/").at(-1));

test("validate keyframes, packet PTS, AAC, maps and WebVTT across actual switch boundaries", async () => {
  const spot = await readFile(".local/media/spot.webm");
  const { playlist } = await hls.createAdaptiveHls({
    pre: spot,
    mid: spot,
    post: spot,
  });
  const captions = read(playlist.match(/URI="([^"]+)"/)[1]);
  const cues = captions
    .split("\n")
    .filter((l) => l.endsWith(".vtt"))
    .map(read);
  assert.equal(cues.length, 21);
  const pts = [];
  for (const [quality, text] of variants(playlist).entries()) {
    assert.match(text, /#EXT-X-TARGETDURATION:2\n/);
    assert.equal(text.match(/#EXTINF:2\.000000,/g).length, 21);
    let init;
    let i = 0;
    for (const line of text.split("\n")) {
      if (line.startsWith("#EXT-X-MAP:"))
        init = bytes(line.match(/URI="([^"]+)"/)[1]);
      if (!line.endsWith(".m4s")) continue;
      const { streams, packets } = JSON.parse(
        execFileSync(
          "ffprobe",
          [
            "-v",
            "error",
            "-protocol_whitelist",
            "pipe",
            "-show_entries",
            "stream=codec_name,height,sample_rate:packet=stream_index,pts_time,flags",
            "-of",
            "json",
            "pipe:0",
          ],
          { input: Buffer.concat([init, bytes(line)]) },
        ),
      );
      assert.equal(streams[0].codec_name, "h264");
      assert.equal(streams[0].height, [360, 540][quality]);
      assert.equal(streams[1].codec_name, "aac");
      assert.equal(streams[1].sample_rate, "48000");
      const video = packets.filter((p) => p.stream_index === 0);
      const audio = packets.filter((p) => p.stream_index === 1);
      assert.equal(video.length, 48);
      assert.ok(video[0].flags.includes("K"));
      const [v, a] = [Number(video[0].pts_time), Number(audio[0].pts_time)];
      assert.ok(Math.abs(v - a) <= 0.022);
      const cue = Number(cues[i].match(/MPEGTS:(\d+)/)[1]) / 90000;
      assert.ok(Math.abs(cue - v) < 0.042);
      assert.ok(
        cues[i].includes(
          i < 5 || (i >= 8 && i < 13) || i >= 16 ? "Reklama" : "Orbita",
        ),
      );
      if (quality === 0) pts[i] = [v, a];
      else assert.deepEqual([v, a], pts[i]);
      i++;
    }
  }
  assert.equal(pts.length, 21);
});
