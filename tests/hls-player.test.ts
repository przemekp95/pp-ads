import { test } from "node:test";
import assert from "node:assert/strict";
import { frameTracker, localPlaylist } from "../apps/admin/stream/HlsPlayer.js";

test("SSAI counts only presented ad frames and releases skipped breaks once", () => {
  const pre = { start: 0, end: 2 },
    mid = { start: 8, end: 10 },
    post = { start: 16, end: 18 };
  const calls: unknown[] = [];
  const tracker = frameTracker([pre, mid, post], (item, action) =>
    calls.push([item, action]),
  );
  assert.deepEqual(calls, []);
  assert.equal(tracker.frame(0), pre);
  tracker.frame(0.1);
  assert.equal(tracker.frame(2), undefined);
  assert.equal(tracker.frame(10), undefined);
  assert.equal(tracker.frame(16.1), post);
  tracker.frame(0.2);
  tracker.finish();
  tracker.finish();
  tracker.frame(8);
  assert.deepEqual(calls, [
    [pre, "confirm"],
    [post, "confirm"],
    [mid, "release"],
  ]);
});
test("SSAI blob resolves local segments only", () => {
  const path = `/hls/${"a".repeat(64)}.ts`;
  const origin = "http://127.0.0.1:4322";
  const playlist = `#EXTM3U\n#EXTINF:2,\n${path}\n#EXT-X-ENDLIST\n`;
  assert.equal(
    localPlaylist(playlist, origin),
    playlist.replace(path, origin + path),
  );
  for (const source of [
    "https://example.com/spot.ts",
    "//example.com/a.ts",
    '#EXT-X-KEY:METHOD=AES-128,URI="https://example.com"',
  ])
    assert.throws(() => localPlaylist(playlist.replace(path, source), origin));
});
