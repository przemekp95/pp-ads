import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { approve } from "./schedule.mjs";
function inspect(path, events) {
  const playlist = path + "/index.m3u8";
  const options = { timeout: 30000, maxBuffer: 4 * 1024 * 1024 };
  const packets = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_packets",
      "-show_entries",
      "packet=stream_index,pts,duration",
      "-of",
      "csv=p=0",
      playlist,
    ],
    options,
  );
  writeFileSync(path + "/packets.csv", packets);
  const counts = [0, 0];
  for (const row of packets.toString().trim().split("\n")) {
    const [stream, pts, duration] = row.split(",").map(Number);
    assert.ok(stream === 0 || stream === 1);
    assert.equal(duration, stream === 0 ? 3750 : 1920);
    assert.equal(pts, 90000 + counts[stream]++ * duration);
  }
  assert.deepEqual(counts, [
    events.length * 48,
    Math.round((events.length * 96000) / 1024),
  ]);
  // Decode the entire archived HLS presentation with fatal demux errors.
  const pixels = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-threads",
      "1",
      "-filter_threads",
      "1",
      "-i",
      playlist,
      "-map",
      "0:v",
      "-vf",
      "crop=2:2:0:0",
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "rgb24",
      "-threads",
      "1",
      "-f",
      "rawvideo",
      "pipe:1",
      "-map",
      "0:a",
      "-f",
      "null",
      "-",
    ],
    options,
  );
  assert.equal(pixels.length, counts[0] * 12);
  for (let frame = 0; frame < counts[0]; frame++) {
    const event = events[Math.floor(frame / 48)];
    const rgb =
      event.kind === "vod"
        ? [0, 0, 255]
        : event.source === "A"
          ? [255, 0, 0]
          : [255, 255, 0];
    assert.ok(
      rgb.every((value, c) => Math.abs(pixels[frame * 12 + c] - value) < 8),
    );
  }
  return counts;
}
export function verifyPlayout(dir) {
  const { draft, revision, maxSegments, realtime } = JSON.parse(
    readFileSync(dir + "/plan.json"),
  );
  const plan = approve(draft);
  assert.equal(plan.revision, revision);
  assert.equal(realtime, true);
  const result = {};
  for (const track of ["r1a", "r1b", "r2a", "r2b"]) {
    const path = dir + "/" + track;
    const events = JSON.parse(readFileSync(path + "/events.json"));
    const dates = [
      ...readFileSync(path + "/index.m3u8", "utf8").matchAll(
        /#EXT-X-PROGRAM-DATE-TIME:(.+)/g,
      ),
    ];
    assert.equal(events.length, maxSegments);
    assert.equal(dates.length, maxSegments);
    let maxDelayMs = 0;
    for (const [i, event] of events.entries()) {
      const slot = plan.slots[i];
      assert.equal(event.index, i);
      assert.equal(event.id, slot.id);
      assert.equal(event.track, track);
      assert.equal(event.source, track.endsWith("a") ? "A" : "B");
      assert.equal(event.kind, i % 2 ? "live" : "vod");
      assert.equal(slot.kind, event.kind);
      assert.equal(event.startMs, slot.startMs);
      assert.equal(event.endMs, slot.endMs);
      assert.equal(Date.parse(dates[i][1]), slot.startMs);
      maxDelayMs = Math.max(
        maxDelayMs,
        Math.abs(event.issuedMs - slot.startMs),
      );
    }
    assert.ok(maxDelayMs <= 2000);
    const [frames, aacPackets] = inspect(path, events);
    result[track] = {
      frames,
      aacPackets,
      maxDelayMs,
      changes: maxSegments - 1,
    };
  }
  writeFileSync(dir + "/verification.json", JSON.stringify(result));
  return result;
}
