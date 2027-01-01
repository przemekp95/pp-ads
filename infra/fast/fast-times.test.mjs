import test from "node:test";
import assert from "node:assert/strict";
import { viewerTimings } from "./fast-times-model.mjs";

const trials = [
  { index: 4, source: "B", fault: "A", injected: 10000, published: 10400 },
  {
    index: 5,
    source: "slate",
    fault: "both",
    injected: 12000,
    published: 12400,
  },
];
const frames = [
  { media: 6, display: 18000, rgb: [251, 0, 0] },
  { media: 8.03, display: 20000, rgb: [253, 254, 0] },
  { media: 10.04, display: 22000, rgb: [128, 129, 128] },
];
test("measure first rendered transition at the intended segment, inclusive thresholds", () => {
  assert.deepEqual(
    viewerTimings(trials, frames).map((t) => t.viewerMs),
    [10000, 10000],
  );
  const slate = viewerTimings(trials, [
    ...frames.slice(0, 2),
    { ...frames[2], display: 27000 },
  ])[1];
  assert.equal(slate.viewerMs, 15000);
  assert.equal(slate.limit, 15000);
});
function switchAt(patch) {
  return viewerTimings(trials, [
    frames[0],
    { ...frames[1], ...patch },
    frames[2],
  ])[0];
}

test("round up fractional milliseconds and reject either limit plus one", () => {
  const change = switchAt({ display: 19998.25 });
  assert.equal(change.viewerMs, 9999);
  assert.equal(change.limit, 10000);
  assert.throws(() => switchAt({ display: 20001 }), /segment 4 took 10001 ms/);
  assert.throws(
    () =>
      viewerTimings(trials, [
        frames[0],
        frames[1],
        { ...frames[2], display: 27001 },
      ]),
    /segment 5 took 15001 ms/,
  );
});

test("publication must fall between injection and display, inclusive", () => {
  const publishedAt = (published) =>
    viewerTimings([{ ...trials[0], published }, trials[1]], frames)[0];
  assert.throws(() => publishedAt(9999), assert.AssertionError);
  assert.equal(publishedAt(10000).viewerMs, 10000);
  assert.equal(publishedAt(20000).viewerMs, 10000);
  assert.throws(() => publishedAt(20001), assert.AssertionError);
});

test("segment tolerance is strictly less than half a second", () => {
  assert.throws(() => switchAt({ media: 7.5 }), /wrong segment/);
  assert.equal(switchAt({ media: 8.499 }).viewerMs, 10000);
});

test("reject a display clock reset even with valid publication times", () => {
  assert.throws(
    () =>
      viewerTimings(trials, [
        { ...frames[0], display: 20001 },
        frames[1],
        frames[2],
      ]),
    /playback clock reset/,
  );
});

test("reject missed segment, stale previous color, wrong order", () => {
  for (const patch of [
    { media: 9.99 },
    { media: 10.1 },
    { rgb: [250, 0, 0] },
    { rgb: [0, 0, 0] },
  ])
    assert.throws(() =>
      viewerTimings(trials, [frames[0], { ...frames[1], ...patch }, frames[2]]),
    );
  assert.throws(() =>
    viewerTimings(trials, [
      { ...frames[0], rgb: [128, 128, 128] },
      ...frames.slice(1),
    ]),
  );
  assert.throws(() => viewerTimings(trials, frames.slice(1)));
  assert.throws(() => viewerTimings(trials, frames.slice(0, 2)));
});
