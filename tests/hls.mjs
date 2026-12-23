import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as stream from "../apps/api/stream/hls.ts";
test("SSAI preserves every 12s excerpt frame and inserts selected creatives across four boundaries", async () => {
  const spot = readFileSync(".local/media/spot.webm");
  const other = execFileSync("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=red:s=960x540:r=24:d=10",
    "-c:v",
    "libvpx-vp9",
    "-deadline",
    "realtime",
    "-f",
    "webm",
    "pipe:1",
  ]);
  const plain = await stream.createHls({});
  const result = await stream.createHls({ pre: spot, mid: other, post: spot });
  assert.deepEqual(result.breaks, [
    { position: "pre", start: 0, end: 10 },
    { position: "mid", start: 16, end: 26 },
    { position: "post", start: 32, end: 42 },
  ]);
  const names = (p) => p.split("\n").filter((x) => x.startsWith("/hls/"));
  const parts = result.playlist.split("#EXT-X-DISCONTINUITY\n").map(names);
  assert.equal(parts.length, 5);
  assert.deepEqual(parts[0], parts[4]);
  assert.notDeepEqual(parts[0], parts[2]);
  assert.deepEqual([...parts[1], ...parts[3]], names(plain.playlist));
  assert.equal(
    (await stream.createHls({ mid: Buffer.from("invalid") })).playlist,
    plain.playlist,
  );
  const dir = mkdtempSync(join(tmpdir(), "proof-"));
  try {
    for (const url of parts.flat())
      writeFileSync(join(dir, url.slice(5)), stream.getSegment(url.slice(5)));
    writeFileSync(
      join(dir, "proof.m3u8"),
      result.playlist.replaceAll("/hls/", ""),
    );
    const probe = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-count_frames",
        "-show_entries",
        "stream=codec_name,width,height,nb_read_frames:format=duration",
        "-of",
        "json",
        join(dir, "proof.m3u8"),
      ]),
    );
    assert.deepEqual(probe.streams, [
      { codec_name: "h264", width: 960, height: 540, nb_read_frames: "1008" },
    ]);
    assert.equal(Number(probe.format.duration), 42);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
