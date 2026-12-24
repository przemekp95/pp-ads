import * as playback from "../apps/admin/stream/Playback.js";
import type { Signed } from "../packages/contracts/break.js";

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

function ranges(...times: number[][]): TimeRanges {
  return {
    length: times.length,
    start: (i) => times[i][0],
    end: (i) => times[i][1],
  };
}

test("SSAI completes once across a boundary or natural end, never across a seek gap", () => {
  const calls: string[] = [];
  const tracker = frameTracker(
    [
      { start: 0, end: 2 },
      { start: 4, end: 6 },
      { start: 8, end: 10 },
    ],
    (s, a) => calls.push(s.start + a),
  );
  tracker.frame(0);
  tracker.frame(2.1, ranges([0, 2.1]));
  tracker.frame(0);
  tracker.frame(2.1, ranges([0, 2.1]));
  tracker.frame(4);
  tracker.frame(6.1, ranges([0, 4.2], [5.9, 6.1]));
  tracker.frame(8);
  tracker.finish(ranges([0, 4.2], [5.9, 10]));
  assert.deepEqual(calls, [
    "0confirm",
    "0complete",
    "4confirm",
    "8confirm",
    "8complete",
  ]);
});

test("CSAI requires continuous playback to the end", () => {
  assert.equal(playback.playedThrough(ranges([0, 1], [1.5, 2]), 0, 2), false);
  assert.equal(playback.playedThrough(ranges([0, 2]), 0, 2), true);
});

test("completion follows confirmation, retries a lost ACK with identical identity", async (t) => {
  const paths: string[] = [];
  const bodies: unknown[] = [];
  const signed = { signature: "test" } as Signed;
  t.mock.method(
    globalThis,
    "fetch",
    async (path: string, options: RequestInit) => {
      paths.push(path);
      bodies.push(options.body);
      if (paths.length === 2) throw Error();
      return Response.json({ state: "spent", completed: true });
    },
  );
  const complete = playback.confirmSpot(signed, false, "pre-roll", () => false);
  assert.deepEqual(paths, ["/api/v1/decisions/confirm"]);
  await complete();
  await complete();
  assert.deepEqual(bodies, Array(3).fill(JSON.stringify(signed)));
  assert.deepEqual(paths, [
    "/api/v1/decisions/confirm",
    "/api/v1/decisions/complete",
    "/api/v1/decisions/complete",
  ]);
});
