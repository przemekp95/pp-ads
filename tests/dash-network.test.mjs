import { test } from "node:test";
import assert from "node:assert/strict";
import { playback } from "./dash-network-model.mjs";
test("separate startup and pauses from actual waiting, keep repeated waiting open", () => {
  const timeline = [
    ["click", 10],
    ["waiting", 20],
    ["playing", 100],
    ["frame", 110],
    ["waiting", 200],
    ["waiting", 210],
    ["playing", 220],
    ["pause", 300],
    ["playing", 400],
    ["ended", 1210],
  ];
  assert.deepEqual(playback(timeline), {
    startupMs: 100,
    activeMs: 1000,
    waitingMs: 20,
    pauseMs: 100,
    ratio: 0.02,
  });
  assert.throws(() => playback(timeline.slice(0, -1)));
  assert.throws(() => playback(timeline.filter(([e]) => e !== "frame")));
  assert.throws(() => playback([...timeline, ["error", 1300]]));
});
